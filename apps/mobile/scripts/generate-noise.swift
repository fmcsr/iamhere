// Zemin gürültüsü (components/backdrop-grain.tsx): tek renkli, düzgün dağılımlı rastgele gri karo.
// 64 pt karonun @2x ve @3x hâlleri; bir gürültü pikseli bir ekran pikseline denk gelir. Tohum sabit, her çalıştırmada
// aynı dosyalar çıkar.
//
//   swift scripts/generate-noise.swift      (apps/mobile içinden)

import AppKit

let point = 64
var state: UInt64 = 0x9E37_79B9_7F4A_7C15

// xorshift64*: hızlı, tekrarlanabilir; görsel gürültü için yeterli.
func next() -> UInt8 {
  state ^= state >> 12
  state ^= state << 25
  state ^= state >> 27
  return UInt8(truncatingIfNeeded: (state &* 0x2545_F491_4F6C_DD1D) >> 56)
}

for scale in [2, 3] {
  let size = point * scale
  var pixels = (0..<(size * size)).map { _ in next() }
  let context = CGContext(
    data: &pixels, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size,
    space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
  let png = NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
  let path = "assets/images/noise@\(scale)x.png"
  try! png.write(to: URL(fileURLWithPath: path))
  print("\(path): \(size)×\(size) px, \(png.count / 1024) KB")
}
