import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';

@Injectable()
export class CryptoService {
  private readonly logger = new Logger(CryptoService.name);
  private readonly algorithm = 'aes-256-gcm';
  private readonly masterKey: Buffer;

  constructor() {
    const rawKey = process.env.ENCRYPTION_MASTER_KEY;
    if (!rawKey) {
      throw new Error('FATAL SECURITY ERROR: ENCRYPTION_MASTER_KEY environment variable is missing.');
    }
    if (rawKey.length === 64) {
      this.masterKey = Buffer.from(rawKey, 'hex');
    } else {
      this.masterKey = crypto.scryptSync(rawKey, 'cinecraft-salt', 32);
    }
  }

  /**
   * Encrypts plaintext string using AES-256-GCM.
   * Returns formatted string: iv:authTag:ciphertext (hex encoded)
   */
  encrypt(plaintext: string): string {
    if (!plaintext) return '';
    try {
      const iv = crypto.randomBytes(16);
      const cipher = crypto.createCipheriv(this.algorithm, this.masterKey, iv);

      let encrypted = cipher.update(plaintext, 'utf8', 'hex');
      encrypted += cipher.final('hex');

      const authTag = cipher.getAuthTag();

      return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
    } catch (error) {
      this.logger.error(`Encryption failed: ${error.message}`, error.stack);
      throw new Error('Encryption operation failed');
    }
  }

  /**
   * Decrypts formatted ciphertext (iv:authTag:ciphertext) using AES-256-GCM.
   */
  decrypt(encryptedData: string): string {
    if (!encryptedData) return '';
    try {
      const parts = encryptedData.split(':');
      if (parts.length !== 3) {
        throw new Error('Invalid encrypted data format');
      }

      const [ivHex, authTagHex, cipherHex] = parts;
      const iv = Buffer.from(ivHex, 'hex');
      const authTag = Buffer.from(authTagHex, 'hex');

      const decipher = crypto.createDecipheriv(this.algorithm, this.masterKey, iv);
      decipher.setAuthTag(authTag);

      let decrypted = decipher.update(cipherHex, 'hex', 'utf8');
      decrypted += decipher.final('utf8');

      return decrypted;
    } catch (error) {
      this.logger.error(`Decryption failed: ${error.message}`, error.stack);
      throw new Error('Decryption operation failed or invalid authentication tag');
    }
  }
}
