import { Module } from '@nestjs/common';
import { CredentialsService } from './credentials.service';
import { CredentialsController } from './credentials.controller';
import { CryptoService } from '../../common/crypto/crypto.service';

@Module({
  controllers: [CredentialsController],
  providers: [CredentialsService, CryptoService],
  exports: [CredentialsService, CryptoService],
})
export class CredentialsModule {}
