import CoreLocation
import GlassineCore
import Observation

/// Keeps a recent position while a roll is on screen. Logging never waits for it.
@MainActor @Observable
final class LocationFinder: NSObject, CLLocationManagerDelegate {
    private(set) var denied = false
    private(set) var last: CLLocation?
    @ObservationIgnored var onFix: () -> Void = {}
    @ObservationIgnored private let manager = CLLocationManager()

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        // Standing still too, or the last fix gets too old to use.
        manager.distanceFilter = kCLDistanceFilterNone
        manager.pausesLocationUpdatesAutomatically = false
    }

    /// A fix from the last five minutes.
    var recent: (lat: Double, lng: Double)? {
        guard let l = last, l.horizontalAccuracy >= 0, l.horizontalAccuracy < 1000, abs(l.timestamp.timeIntervalSinceNow) < 300 else { return nil }
        return ((l.coordinate.latitude * 1e6).rounded() / 1e6, (l.coordinate.longitude * 1e6).rounded() / 1e6)
    }

    func start() {
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
        manager.startUpdatingLocation()
    }
    func stop() { manager.stopUpdatingLocation() }

    nonisolated func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        let status = m.authorizationStatus
        Task { @MainActor in self.denied = status == .denied || status == .restricted }
    }
    nonisolated func locationManager(_ m: CLLocationManager, didUpdateLocations all: [CLLocation]) {
        guard let l = all.last else { return }
        Task { @MainActor in self.last = l; self.onFix() }
    }
    nonisolated func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {} // it keeps trying
}

/// Finds where the phone is once, when asked to.
@MainActor @Observable
final class HereFinder: NSObject, CLLocationManagerDelegate {
    enum State { case idle, looking, denied, failed }
    private(set) var state = State.idle
    @ObservationIgnored var onFound: (Spot) -> Void = { _ in }
    @ObservationIgnored private let manager = CLLocationManager()

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
    }

    func find() {
        switch manager.authorizationStatus {
        case .notDetermined: state = .looking; manager.requestWhenInUseAuthorization()
        case .denied, .restricted: state = .denied
        default: state = .looking; manager.requestLocation()
        }
    }
    /// Something else was chosen, so an answer that comes later is ignored.
    func cancel() { state = .idle; manager.stopUpdatingLocation() }

    nonisolated func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        let status = m.authorizationStatus
        Task { @MainActor in if self.state == .looking && status != .notDetermined { self.find() } }
    }
    nonisolated func locationManager(_ m: CLLocationManager, didUpdateLocations all: [CLLocation]) {
        guard let l = all.last else { return }
        Task { @MainActor in
            guard self.state == .looking else { return }
            // Without precise location it's only somewhere within a few kilometres.
            guard l.horizontalAccuracy >= 0, l.horizontalAccuracy < 1000 else { self.state = .failed; return }
            self.state = .idle
            self.onFound(Spot(lat: l.coordinate.latitude, lng: l.coordinate.longitude))
        }
    }
    nonisolated func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in if self.state == .looking { self.state = .failed } }
    }
}
