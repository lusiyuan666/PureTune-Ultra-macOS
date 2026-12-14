// Release tooling only. The signing key never leaves the build Mac's login keychain.
import CryptoKit
import Foundation
import Security

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.lusiyuan666.puretune.ultra.update-signing.v1",
    kSecAttrAccount as String: "PureTune Ultra macOS Ed25519"
]
let command = CommandLine.arguments.dropFirst().first
guard command == "init" || command == "sign" else { fail("Expected init or sign") }
var value: CFTypeRef?
let status = SecItemCopyMatching(query.merging([kSecReturnData as String: true]) { _, b in b } as CFDictionary, &value)
let key: Curve25519.Signing.PrivateKey
if status == errSecItemNotFound && command == "init" {
    key = Curve25519.Signing.PrivateKey()
    var attrs = query
    attrs[kSecValueData as String] = key.rawRepresentation
    attrs[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    attrs[kSecAttrLabel as String] = "PureTune Ultra for macOS · 更新签名"
    let result = SecItemAdd(attrs as CFDictionary, nil)
    guard result == errSecSuccess else { fail("Keychain write failed \(result)") }
} else {
    guard status == errSecSuccess, let bytes = value as? Data else { fail("Keychain read failed \(status)") }
    key = try Curve25519.Signing.PrivateKey(rawRepresentation: bytes)
}
if command == "init" {
    print(key.publicKey.rawRepresentation.base64EncodedString())
} else {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard data.count <= 32768, let contents = try JSONSerialization.jsonObject(with: data) as? [String: Any],
          contents["product"] as? String == "com.lusiyuan666.puretune.ultra" else { fail("Invalid manifest") }
    print(try key.signature(for: data).base64EncodedString())
}
