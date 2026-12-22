import AVFoundation
import SwiftUI

/// Live camera picture that reads one code, then stops.
struct CodeScanner: View {
    let types: [AVMetadataObject.ObjectType]
    /// Returns true if the code was the right kind.
    let found: (String) -> Bool
    @State private var problem: String?

    var body: some View {
        ZStack {
            Color.black
            if let problem {
                Text(problem).foregroundStyle(.white).multilineTextAlignment(.center).padding(24)
            } else { Preview(types: types, found: found) }
        }
        .task {
            if AVCaptureDevice.default(for: .video) == nil { problem = "This device has no camera." }
            else if !(await AVCaptureDevice.requestAccess(for: .video)) { problem = "Glassine isn't allowed to use the camera. Turn it on in Settings, Apps, Glassine." }
        }
    }

    private struct Preview: UIViewRepresentable {
        let types: [AVMetadataObject.ObjectType]
        let found: (String) -> Bool
        func makeCoordinator() -> Reader { Reader(found: found) }
        func makeUIView(context: Context) -> PreviewView {
            let v = PreviewView()
            v.layerView.videoGravity = .resizeAspectFill
            context.coordinator.start(types: types, on: v.layerView)
            return v
        }
        func updateUIView(_ v: PreviewView, context: Context) {}
        static func dismantleUIView(_ v: PreviewView, coordinator: Reader) { coordinator.stop() }
    }

    private final class PreviewView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var layerView: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    private final class Reader: NSObject, AVCaptureMetadataOutputObjectsDelegate {
        let session = AVCaptureSession()
        let queue = DispatchQueue(label: "glassine.scanner")
        let found: (String) -> Bool
        var done = false
        init(found: @escaping (String) -> Bool) { self.found = found }

        func start(types: [AVMetadataObject.ObjectType], on layer: AVCaptureVideoPreviewLayer) {
            layer.session = session
            queue.async { [self] in
                guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else { return }
                session.addInput(input)
                let out = AVCaptureMetadataOutput()
                guard session.canAddOutput(out) else { return }
                session.addOutput(out)
                out.setMetadataObjectsDelegate(self, queue: .main)
                out.metadataObjectTypes = types.filter(out.availableMetadataObjectTypes.contains)
                session.startRunning()
            }
        }
        func stop() { queue.async { [session] in session.stopRunning() } }

        func metadataOutput(_ o: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from c: AVCaptureConnection) {
            guard !done, let text = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue, found(text) else { return }
            done = true
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            stop()
        }
    }
}

/// The system camera, for one reference photo.
struct CameraPicker: UIViewControllerRepresentable {
    static var available: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }
    let taken: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIViewController(context: Context) -> UIImagePickerController {
        let p = UIImagePickerController()
        p.sourceType = .camera
        p.delegate = context.coordinator
        return p
    }
    func updateUIViewController(_ p: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker
        init(_ parent: CameraPicker) { self.parent = parent }
        func imagePickerController(_ p: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage { parent.taken(image) }
            parent.dismiss()
        }
        func imagePickerControllerDidCancel(_ p: UIImagePickerController) { parent.dismiss() }
    }
}
