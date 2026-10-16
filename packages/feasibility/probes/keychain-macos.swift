import Foundation
import Security

// Only a uniquely named synthetic item is created, replaced, read, and deleted.
let service = "essential-budget.feasibility." + UUID().uuidString
let identity: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: "synthetic-owner",
    kSecAttrSynchronizable as String: false,
]

func requireStatus(_ actual: OSStatus, _ expected: OSStatus, _ operation: String) throws {
    if actual != expected {
        throw NSError(domain: "Keychain feasibility: " + operation, code: Int(actual))
    }
}

func exerciseKeychain() throws {
    var add = identity
    add[kSecValueData as String] = Data("synthetic-first-value".utf8)
    try requireStatus(SecItemAdd(add as CFDictionary, nil), errSecSuccess, "create")
    defer { SecItemDelete(identity as CFDictionary) }
    try requireStatus(SecItemAdd(add as CFDictionary, nil), errSecDuplicateItem, "duplicate")
    let replacement = Data("synthetic-replacement-value".utf8)
    try requireStatus(SecItemUpdate(identity as CFDictionary, [kSecValueData as String: replacement] as CFDictionary), errSecSuccess, "replace")
    var read = identity
    read[kSecReturnData as String] = true
    read[kSecMatchLimit as String] = kSecMatchLimitOne
    var value: CFTypeRef?
    try requireStatus(SecItemCopyMatching(read as CFDictionary, &value), errSecSuccess, "read")
    guard value as? Data == replacement else {
        throw NSError(domain: "Keychain feasibility: readback", code: 1)
    }
    try requireStatus(SecItemDelete(identity as CFDictionary), errSecSuccess, "delete")
    try requireStatus(SecItemCopyMatching(read as CFDictionary, &value), errSecItemNotFound, "absence")
    print("macOS keychain create, duplicate refusal, replacement, readback, deletion and absence passed")
}

do {
    try exerciseKeychain()
} catch let error as NSError {
    print("macOS keychain feasibility failed with status", error.code)
    exit(1)
}
