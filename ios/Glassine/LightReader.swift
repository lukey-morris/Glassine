@preconcurrency import AVFoundation
import GlassineCore
import SwiftUI

/// Reads the light from what the phone's own camera chose for it. Nothing is recorded.
@MainActor @Observable
final class LightReader {
    enum Light: Equatable {
        case waiting
        /// An exposure value at ISO 100. `orDarker` when the camera is at its limit, so it may not see how dark it is.
        /// `steady` once the camera has settled on it.
        case reads(Double, orDarker: Bool = false, steady: Bool = true)
        case cannot(String, settings: Bool = false)
    }
    private(set) var light = Light.waiting
    private(set) var canSpot = true

    @ObservationIgnored fileprivate let session = AVCaptureSession()
    @ObservationIgnored fileprivate var camera: AVCaptureDevice?
    @ObservationIgnored private let queue = DispatchQueue(label: "glassine.meter")
    @ObservationIgnored private var settles = Date.distantPast
    @ObservationIgnored fileprivate weak var preview: AVCaptureVideoPreviewLayer?

    @ObservationIgnored private var recent: [Double] = []

    /// For the simulator, which has no camera. With two numbers, the light changes from one to the other after 3 seconds.
    private static let pretend: [Double] = {
        #if DEBUG
        (ProcessInfo.processInfo.environment["METER_EV"] ?? "").split(separator: ",").compactMap { Double($0) }
        #else
        []
        #endif
    }()
    static var isPretend: Bool { !pretend.isEmpty }

    /// Runs until its task is cancelled.
    func run() async {
        if let ev = Self.pretend.first {
            light = .reads(ev)
            if Self.pretend.count > 1, (try? await Task.sleep(for: .seconds(3))) != nil { light = .reads(Self.pretend[1]) }
            return
        }
        guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else { light = .cannot("This device has no camera."); return }
        guard await AVCaptureDevice.requestAccess(for: .video) else {
            light = .cannot("To read the light, Glassine needs to use the camera.", settings: true)
            return
        }
        self.camera = camera
        canSpot = camera.isExposurePointOfInterestSupported
        let started = await withCheckedContinuation { answer in
            queue.async { [session] in
                if session.inputs.isEmpty {
                    guard let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else { answer.resume(returning: false); return }
                    session.beginConfiguration()
                    session.sessionPreset = .photo // the whole of what the lens sees
                    session.addInput(input)
                    session.commitConfiguration()
                }
                session.startRunning()
                answer.resume(returning: session.isRunning)
            }
        }
        guard started else { light = .cannot("The camera didn't start. Close other apps that use it, then try again."); return }
        meter(at: nil)
        while !Task.isCancelled {
            sample(camera)
            try? await Task.sleep(for: .milliseconds(120))
        }
        queue.async { [session] in session.stopRunning() }
    }

    private func sample(_ c: AVCaptureDevice) {
        guard session.isRunning, !session.isInterrupted, Date.now > settles else { light = .waiting; return }
        let off = Double(c.exposureTargetOffset)
        guard let ev = LightMeter.light(aperture: Double(c.lensAperture), seconds: c.exposureDuration.seconds, iso: Double(c.iso), off: off) else { return }
        recent = recent.suffix(3) + [ev]
        let still = recent.count == 4 && recent.max()! - recent.min()! < 0.15 && !c.isAdjustingExposure
        light = .reads(ev, orDarker: off < -1.5 && c.iso >= c.activeFormat.maxISO * 0.98, steady: still || Date.now > settles.addingTimeInterval(1.5)) // flickering lamps never settle
    }

    /// Meters the middle of a spot in the picture, or with nil the whole scene.
    func meter(at p: CGPoint?) {
        guard Self.pretend.isEmpty, let camera else { return }
        if camera.isExposurePointOfInterestSupported, (try? camera.lockForConfiguration()) != nil {
            camera.exposurePointOfInterest = p.flatMap { preview?.captureDevicePointConverted(fromLayerPoint: $0) } ?? CGPoint(x: 0.5, y: 0.5)
            if camera.isExposureModeSupported(.continuousAutoExposure) { camera.exposureMode = .continuousAutoExposure }
            camera.unlockForConfiguration()
        }
        recent = []
        settles = .now.addingTimeInterval(0.3) // until then, it still has the last spot's exposure
        light = .waiting
    }
}

/// What the camera sees.
struct LightPreview: UIViewRepresentable {
    let reader: LightReader
    func makeUIView(context: Context) -> Picture { Picture(reader) }
    func updateUIView(_ v: Picture, context: Context) { v.turn() }

    final class Picture: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        private var picture: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
        private let reader: LightReader
        private var level: AVCaptureDevice.RotationCoordinator?
        private var watch: NSKeyValueObservation?

        init(_ reader: LightReader) {
            self.reader = reader
            super.init(frame: .zero)
            picture.videoGravity = .resizeAspectFill
            picture.session = reader.session
            reader.preview = picture
            isUserInteractionEnabled = false
        }
        required init?(coder: NSCoder) { nil }

        override func layoutSubviews() { super.layoutSubviews(); turn() }
        /// Keeps the picture upright with the phone on its side.
        func turn() {
            if level == nil, let camera = reader.camera {
                let l = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: picture)
                level = l
                watch = l.observe(\.videoRotationAngleForHorizonLevelPreview) { [weak self] _, _ in DispatchQueue.main.async { self?.turn() } }
            }
            guard let angle = level?.videoRotationAngleForHorizonLevelPreview, let c = picture.connection, c.isVideoRotationAngleSupported(angle) else { return }
            c.videoRotationAngle = angle
        }
    }
}
