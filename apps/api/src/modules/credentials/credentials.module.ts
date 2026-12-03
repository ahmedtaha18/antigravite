import { Module } from '@nestjs/common';
import { CredentialsService } from './credentials.service';
import { CredentialsController, ProvidersHealAliasController } from './credentials.controller';
import { CryptoService } from '../../common/crypto/crypto.service';

@Module({
  controllers: [CredentialsController, ProvidersHealAliasController],
  providers: [CredentialsService, CryptoService],
  exports: [CredentialsService, CryptoService],
})
export class CredentialsModule {}
