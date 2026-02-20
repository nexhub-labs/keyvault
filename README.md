# KeyVault Core API

A **Zero-Knowledge** password vault API built with NestJS. Your passwords are encrypted on your device before they ever reach the server, ensuring maximum security.

## Overview

KeyVault Core provides a secure backend for storing encrypted password blobs. Unlike traditional password managers, our **Zero-Knowledge Architecture** means:

-   The server **never** sees your plain-text passwords.
-   The server **never** stores your encryption key.
-   Even in a database breach, attackers get only unreadable ciphertext.

This is the same security model used by industry leaders like **Bitwarden** and **1Password**.

## Features

-   **Zero-Knowledge Storage**: Store pre-encrypted password blobs.
-   **Secure Password Generation**: Generate strong, random passwords.
-   **API Key Authentication**: All sensitive endpoints require an API key.
-   **Supabase Integration**: User authentication handled via Supabase.
-   **Rate Limiting**: Built-in throttling to prevent abuse.

## Security Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        USER'S DEVICE                            │
│                                                                 │
│  Master Password ──► PBKDF2 ──► Encryption Key (never leaves)   │
│                                         │                       │
│  Plain Password ──► AES-256-GCM ──► Encrypted Blob + IV         │
│                                              │                  │
└──────────────────────────────────────────────│──────────────────┘
                                               ▼
┌─────────────────────────────────────────────────────────────────┐
│                        KEYVAULT CORE SERVER                         │
│                                                                 │
│  Stores: { encryptedData, iv, keyName, userId }                 │
│  Does NOT have: Master Password, Encryption Key, Plain Password │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

## Installation

1.  Clone the repository:

    ```bash
    git clone https://github.com/alphadevking/keyvault.git
    cd keyvault
    ```

2.  Install dependencies:

    ```bash
    npm install
    ```

3.  Configure environment variables (copy `.env.example` to `.env.local`):

    ```bash
    cp .env.example .env.local
    # Edit .env.local with your MongoDB and Supabase credentials
    ```

4.  Start the development server:

    ```bash
    npm run start:dev
    ```

## Documentation
    
KeyVault Core API uses **Swagger** for interactive API documentation. When the server is running, you can access the documentation at:
    
- **Swagger UI**: `http://localhost:3000/docs`
    
This provides a complete, up-to-date list of all endpoints, including authentication requirements and request/response schemas.

## Frontend Integration

The frontend must handle encryption/decryption using the **Web Crypto API**:

```javascript
// Derive key from Master Password
async function deriveKey(masterPassword, salt) {
  const encoder = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw', encoder.encode(masterPassword), 'PBKDF2', false, ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: encoder.encode(salt), iterations: 100000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']
  );
}

// Encrypt before storing
async function encrypt(plainPassword, masterPassword, salt) {
  const key = await deriveKey(masterPassword, salt);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plainPassword);
  const encrypted = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return {
    encryptedData: btoa(String.fromCharCode(...new Uint8Array(encrypted))),
    iv: btoa(String.fromCharCode(...iv))
  };
}
```

## License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See the [LICENSE](LICENSE) file for details.

### Why AGPL-3.0?
The KeyVault Core backend is the core of our security infrastructure. We use the AGPL license to protect our SaaS business model while remaining open-source. This ensures that any entity offering KeyVault Core as a service must contribute their modifications back to the community, preventing closed-source forks that could undermine the project's integrity.

## Contributing

Pull requests are welcome. For major changes, please open an issue first to discuss what you would like to change.

## Author

Favour Orukpe

-   GitHub: [alphadevking](https://github.com/alphadevking)
-   Twitter: [@alphadevking](https://twitter.com/alphadevking_1)
