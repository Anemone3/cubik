# Certificados de prueba

Solo para `tests/services/tailscale-tunnel.test.mjs`. Nada de esto se usa
fuera de los tests y las llaves no protegen nada.

- `ca.pem`: autoridad de prueba (su llave no se guardó).
- `root.pem`: `cubik-root.tailnet.invalid`, firmado por `ca.pem`.
- `other.pem`: `otro.tailnet.invalid`, firmado por `ca.pem`.
- `impostor.pem`: `cubik-root.tailnet.invalid`, firmado por otra autoridad
  que el test no conoce.

Vencen en 2126. Se generaron con `openssl req`/`openssl x509` (EC P-256).
