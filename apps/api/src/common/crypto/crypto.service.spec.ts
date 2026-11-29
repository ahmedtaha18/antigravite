import { CryptoService } from './crypto.service';

describe('CryptoService (AES-256-GCM)', () => {
  let service: CryptoService;

  beforeEach(() => {
    process.env.ENCRYPTION_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    service = new CryptoService();
  });

  it('should encrypt and decrypt plaintext successfully (roundtrip)', () => {
    const sensitiveApiKey = 'sk-proj-super-secret-ai-token-123456789';
    const encrypted = service.encrypt(sensitiveApiKey);

    expect(encrypted).toBeDefined();
    expect(encrypted).not.toEqual(sensitiveApiKey);
    expect(encrypted.split(':')).toHaveLength(3); // iv:authTag:ciphertext

    const decrypted = service.decrypt(encrypted);
    expect(decrypted).toEqual(sensitiveApiKey);
  });

  it('should generate distinct ciphertexts for identical plaintexts due to random IVs', () => {
    const text = 'constant-provider-credential';
    const enc1 = service.encrypt(text);
    const enc2 = service.encrypt(text);

    expect(enc1).not.toEqual(enc2);
    expect(service.decrypt(enc1)).toEqual(text);
    expect(service.decrypt(enc2)).toEqual(text);
  });

  it('should throw an error when ciphertext is tampered with', () => {
    const text = 'my-api-key';
    const encrypted = service.encrypt(text);
    const parts = encrypted.split(':');
    
    // Corrupt the ciphertext bytes
    const tampered = `${parts[0]}:${parts[1]}:badbeef9999`;

    expect(() => service.decrypt(tampered)).toThrow();
  });

  it('should handle empty input strings gracefully', () => {
    expect(service.encrypt('')).toEqual('');
    expect(service.decrypt('')).toEqual('');
  });

  it('should throw immediately on initialization if ENCRYPTION_MASTER_KEY is missing (fail-fast)', () => {
    const savedKey = process.env.ENCRYPTION_MASTER_KEY;
    delete process.env.ENCRYPTION_MASTER_KEY;
    try {
      expect(() => new CryptoService()).toThrow(/ENCRYPTION_MASTER_KEY environment variable is missing/);
    } finally {
      process.env.ENCRYPTION_MASTER_KEY = savedKey;
    }
  });
});
