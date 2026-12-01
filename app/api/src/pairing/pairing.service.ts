import { Injectable, Logger, OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from "path";
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { get } from "node:http";
import QRCode from 'qrcode';



const identitySchema = z.object({
    version: z.literal(1),
    cubicleId: z.uuid(),
    serverId: z.uuid(),
    name: z.string().min(1),
});

const tailscaleStatusSchema = z.object({
    BackendState: z.string(),
    Self: z
        .object({
            DNSName: z.string().optional(),
        })
        .nullable()
        .optional(),
});

type Identity = z.infer<typeof identitySchema>;

export interface PairingPayload {
    version: 1;
    cubicleId: string;
    serverId: string;
    name: string;
    baseUrl: string;
}

function hasErrorCode(error: unknown, code: string): boolean {
    return (
        error instanceof Error &&
        'code' in error &&
        error.code === code
    );
}

@Injectable()
export class PairingService implements OnModuleInit {

    private readonly logger = new Logger(PairingService.name)

    private readonly socketPath =
        process.env.TAILSCALE_SOCKET ??
        '/var/run/tailscale/tailscaled.sock';

    private readonly dataDir = process.env.DATA_DIR ?? join(process.cwd(), 'data')

    private identity!: Identity

    async onModuleInit(): Promise<void> {
        this.identity = await this.loadOrCreateIdentity()
    }

    private async loadOrCreateIdentity(): Promise<Identity> {
        await mkdir(this.dataDir, { recursive: true })
        const filePath = join(this.dataDir, 'identity.json')

        try {
            const content = await readFile(filePath, 'utf-8')
            return identitySchema.parse(JSON.parse(content))
        } catch (error) {
            // Un archivo existente pero inválido no se reemplaza silenciosamente.
            if (!hasErrorCode(error, 'ENOENT')) {
                throw error;
            }
        }

        const identity: Identity = {
            version: 1,
            cubicleId: randomUUID(),
            serverId: randomUUID(),
            name: 'Mi Cubículo',
        }

        try {
            await writeFile(filePath, JSON.stringify(identity, null, 2), {
                encoding: 'utf-8',
                flag: 'wx',
                mode: 0o600
            })

            return identity
        } catch (error) {
            // Otro proceso pudo crear el archivo mientras se inicializaba.
            if (!hasErrorCode(error, 'EEXIST')) {
                throw error;
            }

            const content = await readFile(filePath, 'utf8');
            return identitySchema.parse(JSON.parse(content));
        }
    }

    private readTailscaleStatus(): Promise<unknown> {
        return new Promise((resolve, reject) => {
            const request = get({
                socketPath: this.socketPath,
                path: '/localapi/v0/status?peers=false',
                headers: {
                    host: 'local-tailscaled.sock'
                },
                signal: AbortSignal.timeout(5_000)
            }, (response) => {
                response.setEncoding('utf-8');

                const readResponse = async (): Promise<unknown> => {
                    let body = "";

                    for await (const chunk of response) {
                        body += String(chunk);

                        if (body.length > 1_048_576) {
                            throw new Error('La respuesta de tailscale supera el tamaño esperado')
                        }
                    }

                    if (response.statusCode != 200) {
                        throw new Error(`La LocalAPI respondió HTTP ${response.statusCode}`)
                    }
                    return JSON.parse(body) as unknown;
                }

                void readResponse().then(resolve, reject)

            })

            request.once('error', reject)
        })
    }





    async getQrPng(): Promise<Buffer> {
        const payload = await this.getPayload()

        return QRCode.toBuffer(JSON.stringify(payload), {
            type: 'png',
            width: 480,
            margin: 4,
            errorCorrectionLevel: 'M'
        })
    }



    async getPayload(): Promise<PairingPayload> {
        try {
            const status = tailscaleStatusSchema.parse(await this.readTailscaleStatus())

            const dnsName = status.Self?.DNSName?.trim().replace(/\.+$/, '')
                .toLowerCase();

            if (status.BackendState != 'Running' || !dnsName) {
                throw new ServiceUnavailableException('Conecta y autoriza Tailscale antes de generar el QR.')
            }

            // HTTPS corresponde al Serve que ya configuraste en el puerto 443.
            const publicUrl = new URL(`https://${dnsName}/`);
            if (
                publicUrl.hostname !== dnsName ||
                publicUrl.pathname !== '/' ||
                publicUrl.search ||
                publicUrl.hash
            ) {
                throw new Error('Tailscale devolvió un nombre DNS inválido.');
            }

            return {
                version: 1,
                cubicleId: this.identity.cubicleId,
                serverId: this.identity.serverId,
                name: this.identity.name,
                baseUrl: publicUrl.href,
            };

        } catch (error) {
            if (error instanceof ServiceUnavailableException) {
                throw error;
            }

            this.logger.warn(
                error instanceof Error ? error.message : String(error),
            );

            throw new ServiceUnavailableException(
                'No se pudo consultar Tailscale desde el contenedor.',
            );
        }
    }

}