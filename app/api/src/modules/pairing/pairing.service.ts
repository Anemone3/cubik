import { Injectable } from '@nestjs/common';
import QRCode from 'qrcode';

import { IdentityService } from '../identity/identity.service';
import { TailscaleService } from '../network/tailscale/tailscale.service';
import { PairingPayload } from './pairing.schema';

@Injectable()
export class PairingService {
  constructor(
    private readonly identityService: IdentityService,
    private readonly tailscaleService: TailscaleService,
  ) {}

  async getPayload(): Promise<PairingPayload> {
    const identity = this.identityService.getIdentity();

    const baseUrl = await this.tailscaleService.getBaseUrl();

    return {
      ...identity,
      baseUrl,
      // `baseUrl` always ends in a slash.
      apiUrl: `${baseUrl}api`,
    };
  }

  async getTailscaleLogin(): Promise<{ loginUrl: string | null }> {
    return { loginUrl: await this.tailscaleService.getLoginUrl() };
  }

  async getQrPng(): Promise<Buffer> {
    const payload = await this.getPayload();

    return QRCode.toBuffer(JSON.stringify(payload), {
      type: 'png',
      width: 480,
      margin: 4,
      errorCorrectionLevel: 'M',
    });
  }
}
