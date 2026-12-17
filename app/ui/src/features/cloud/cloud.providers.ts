import type { CloudProvider } from './cloud.models'

/**
 * The clouds Cubik can copy to, with what each one asks of the person. Both
 * have a free plan. What is said here comes from each provider's own
 * documentation, checked in December 2026.
 */
export const CLOUD_PROVIDERS: CloudProvider[] = [
  {
    id: 'google-drive',
    name: 'Google Drive',
    freePlan: '15 GB gratis, compartidos con Gmail y Google Fotos.',
    access:
      'Con OAuth: creas una credencial en Google Cloud y autorizas a este equipo con tu cuenta. Cubik nunca ve tu contraseña.',
    fields: [
      {
        key: 'clientId',
        label: 'ID de cliente',
        placeholder: '1234567890-abc123.apps.googleusercontent.com',
        hint: 'De un cliente OAuth de tipo «TV y dispositivos de entrada limitada».',
      },
      {
        key: 'clientSecret',
        label: 'Secreto de cliente',
        hint: 'Aparece junto al ID de cliente al crear la credencial. Se guarda en este equipo y no vuelve a mostrarse.',
        secret: true,
      },
    ],
    caveats: [
      'Usar la API de Drive no cuesta. El límite es el espacio de tu cuenta.',
      'Publica la pantalla de consentimiento («En producción»). En modo «Prueba» Google caduca el permiso cada 7 días y la copia se detiene.',
      'Cubik pide solo el permiso «drive.file»: ve los archivos que él sube, no el resto de tu Drive.',
      'Una cuenta de servicio no sirve con una cuenta gratuita: desde abril de 2025 no tiene espacio propio.',
    ],
    setupUrl: 'https://console.cloud.google.com/apis/credentials',
    setupLabel: 'Abrir las credenciales de Google Cloud',
  },
  {
    id: 'mega',
    name: 'MEGA',
    freePlan: '20 GB gratis, sin límite de tamaño por archivo.',
    access:
      'Con el correo y la contraseña de la cuenta. MEGA no ofrece OAuth, así que este equipo inicia sesión como tú.',
    fields: [
      {
        key: 'email',
        label: 'Correo de la cuenta',
        placeholder: 'cubik@ejemplo.com',
        hint: 'Conviene una cuenta de MEGA solo para Cubik.',
      },
      {
        key: 'password',
        label: 'Contraseña',
        hint: 'Este equipo la necesita para iniciar sesión y para cifrar los archivos.',
        secret: true,
      },
      {
        key: 'twoFactorCode',
        label: 'Código de verificación',
        placeholder: '123456',
        hint: 'Solo si la cuenta tiene verificación en dos pasos. Se usa una vez, al conectar.',
        optional: true,
      },
    ],
    caveats: [
      'Los archivos se cifran antes de salir de este equipo: MEGA no puede leerlos.',
      'Este equipo tiene que guardar tu contraseña, o una sesión que vale lo mismo. Por eso conviene una cuenta aparte.',
      'En una cuenta gratuita descargar tiene un límite que depende de tu dirección IP y de las últimas 6 horas. Recuperar una copia grande puede tardar días.',
      'El almacenamiento de MEGA compatible con S3 (S4) es de pago.',
    ],
    setupUrl: 'https://mega.io/register',
    setupLabel: 'Crear una cuenta de MEGA',
    unavailable:
      'Todavía no se puede conectar. Este equipo tendría que guardar la contraseña de tu cuenta, y eso se hará cuando pueda guardarla cifrada.',
  },
]
