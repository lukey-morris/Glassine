import CoreLocation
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
        manager.distanceFilter = 10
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
