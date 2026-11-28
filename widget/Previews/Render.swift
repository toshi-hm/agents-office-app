import AppKit
import SwiftUI

@main
struct RenderPreviews {
    @MainActor
    static func main() throws {
        let fixture = URL(fileURLWithPath: CommandLine.arguments[1])
        let output = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
        let feed = expandedSample(from: try FeedState.decode(Data(contentsOf: fixture)))

        let previews: [(String, FeedLayout, CGFloat, CGFloat)] = [
            ("small-tasks", .tasks([]), 158, 158),
            ("small-agents", .agents, 158, 158),
            ("medium", .summary, 338, 158),
            ("large", .attention, 338, 354),
            ("extra-large", .full, 716, 354),
        ]

        try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        for (name, layout, width, height) in previews {
            for scheme in [ColorScheme.light, .dark] {
                let content = WidgetContent(layout: layout, state: .loaded(feed))
                    .padding(16)
                    .frame(width: width, height: height)
                    .background(.background)
                    .clipShape(RoundedRectangle(cornerRadius: 22))
                    .environment(\.colorScheme, scheme)
                let renderer = ImageRenderer(content: content)
                renderer.scale = 2
                guard let image = renderer.cgImage,
                      let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
                    throw CocoaError(.fileWriteUnknown)
                }
                try png.write(to: output.appendingPathComponent("\(name)\(scheme == .dark ? "-dark" : "").png"))
            }
        }
    }
}
