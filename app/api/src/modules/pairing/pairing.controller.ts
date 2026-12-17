import {
  Body,
  Controller,
  Get,
  Header,
  Put,
  Req,
  StandardSchemaValidationPipe,
  StreamableFile,
  UsePipes,
} from '@nestjs/common';

import { CallerService, type CallerSource } from '../network/caller.service';
import {
  machineNameSchema,
  type SetMachineName,
} from '../network/tailscale/machine-name';
import { MachineNameService } from '../network/tailscale/machine-name.service';
import { PairingService } from './pairing.service.js';

@Controller('setup')
@UsePipes(new StandardSchemaValidationPipe())
export class PairingController {
  constructor(
    private readonly pairingService: PairingService,
    private readonly machineNameService: MachineNameService,
    private readonly callerService: CallerService,
  ) {}

  @Get('connection')
  @Header('Cache-Control', 'no-store')
  getConnection() {
    return this.pairingService.getPayload();
  }

  @Get('tailscale/login')
  @Header('Cache-Control', 'no-store')
  getTailscaleLogin() {
    return this.pairingService.getTailscaleLogin();
  }

  /** How this machine is called in the tailnet. */
  @Get('tailscale/name')
  @Header('Cache-Control', 'no-store')
  getMachineName() {
    return this.machineNameService.get();
  }

  /** Changes it. Only from this machine, and it answers once Tailscale has it. */
  @Put('tailscale/name')
  @Header('Cache-Control', 'no-store')
  async setMachineName(
    @Req() request: CallerSource,
    @Body({ schema: machineNameSchema }) input: SetMachineName,
  ) {
    return this.machineNameService.set(
      input.name,
      await this.callerService.resolve(request),
    );
  }

  @Get('qr.png')
  @Header('Cache-Control', 'no-store')
  async getQr(): Promise<StreamableFile> {
    const image = await this.pairingService.getQrPng();

    return new StreamableFile(image, {
      type: 'image/png',
    });
  }

  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  getSetupPage(): string {
    return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Enlazar Cubículo</title>
    <style>
      body {
        font-family: system-ui, sans-serif;
        max-width: 560px;
        margin: 48px auto;
        padding: 0 20px;
        text-align: center;
      }
      img {
        display: block;
        width: 100%;
        max-width: 480px;
        margin: 24px auto;
      }
    </style>
  </head>
  <body>
    <h1>Enlazar celular</h1>
    <p>Abre tu APK y pulsa «Escanear QR».</p>
    <img src="/setup/qr.png" alt="QR para enlazar este Cubículo">
    <p>El celular debe estar conectado a tu red privada de Tailscale.</p>
    <a href="/setup/connection">Ver configuración del enlace</a>
  </body>
</html>`;
  }
}
