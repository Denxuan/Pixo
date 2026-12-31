import AppKit

// Finder stores this override in file metadata, outside the signed disk image.
guard CommandLine.arguments.count == 2,
      CommandLine.arguments[1].hasSuffix(".dmg"),
      FileManager.default.fileExists(atPath: CommandLine.arguments[1]),
      let icon = NSImage(contentsOfFile: "src-tauri/icons/icon.icns") else {
    fatalError("Run swift scripts/set-dmg-icon.swift <file.dmg> from the project root")
}
let path = URL(fileURLWithPath: CommandLine.arguments[1]).path
guard NSWorkspace.shared.setIcon(icon, forFile: path, options: []) else {
    fatalError("Cannot set Finder icon for \(path)")
}
