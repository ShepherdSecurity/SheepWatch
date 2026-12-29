// Passwords are sealed by Windows (Electron safeStorage). If that isn't available we refuse to save one.
export function seal(safeStorage, text) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("This PC can't store passwords safely, so nothing was saved.");
  return safeStorage.encryptString(String(text)).toString('base64');
}

export function unseal(safeStorage, sealed) {
  return safeStorage.decryptString(Buffer.from(sealed, 'base64'));
}
