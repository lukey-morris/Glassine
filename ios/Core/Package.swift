// swift-tools-version: 5.9
import PackageDescription

// Everything that doesn't need an iPhone: the data, the offline queue and the sync messages.
let package = Package(
    name: "GlassineCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "GlassineCore", targets: ["GlassineCore"])],
    targets: [
        .target(name: "GlassineCore"),
        .testTarget(name: "GlassineCoreTests", dependencies: ["GlassineCore"]),
    ]
)
