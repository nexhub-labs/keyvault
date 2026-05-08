<div align="center">
  <h1>🔐 KeyVault Core API</h1>
  <p><strong>A Next-Generation, Zero-Knowledge Security Vault Built for Scale</strong></p>

  <p>
    <img src="https://img.shields.io/badge/NestJS-E0234E?style=for-the-badge&logo=nestjs&logoColor=white" alt="NestJS" />
    <img src="https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/License-AGPL%203.0-blue?style=for-the-badge" alt="License" />
  </p>
</div>

---

## 📖 Overview

KeyVault Core provides a highly secure, scalable backend for storing encrypted secrets. Built around a **Zero-Knowledge Architecture**, it ensures that your sensitive data remains entirely opaque to the server.

Unlike traditional storage, our security model guarantees:
- 🚫 **No Plaintext Access:** The server never receives or processes your plain-text secrets.
- 🔑 **No Key Storage:** Your encryption keys never leave your device.
- 🛡️ **Breach Resilience:** In the event of a database compromise, attackers only obtain unreadable ciphertext.

---

## ✨ Enterprise-Grade Features

- 🔒 **Zero-Knowledge Architecture:** True end-to-end encryption for all stored blobs.
- 🚀 **Advanced Authentication:** Seamless, passwordless flows using **Passkeys (WebAuthn)** alongside multi-factor authentication (**TOTP**).
- 👥 **Organization & Family Sharing:** Securely share and manage access to secrets across teams and family members.
- 🗂️ **Project Scoping:** Organize credentials logically by projects and environments.
- 🚑 **Emergency Access:** Configurable fallback mechanisms to grant trusted delegates access in critical situations.
- 🩺 **Security Health Monitoring:** Automated analysis capabilities to detect compromised, reused, or weak credentials.
- 📜 **Audit Logging:** Comprehensive tracking of all vault access and modifications for strict accountability.
- 🛡️ **Robust Abuse Protection:** Built-in rate limiting and throttling to prevent brute-force attacks.

---

## 🏗️ Security Architecture

Our system is designed with a strict separation of concerns between the client interface and the server backend.

```text
┌─────────────────────────┐               ┌─────────────────────────┐
│      CLIENT DEVICE      │               │   KEYVAULT CORE API     │
│                         │               │                         │
│ 1. Key Derivation       │   Encrypted   │ 1. Authenticate Request │
│ 2. Local Encryption   ──┼───────────────┼─► 2. Validate Access    │
│ 3. Secure Transport     │     Payload   │ 3. Store Ciphertext     │
│                         │               │                         │
└─────────────────────────┘               └─────────────────────────┘
```

> **Note on Client Integration:** Client applications are responsible for implementing cryptographic operations locally (e.g., using secure, platform-native encryption APIs) before transmitting payloads to the KeyVault Core API. The API explicitly expects pre-encrypted data and does not enforce specific local encryption platforms (like the Web Crypto API or native libraries), as long as the encryption standard is maintained.

---

## 🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or higher)
- [npm](https://www.npmjs.com/) or [pnpm](https://pnpm.io/)

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/alphadevking/keyvault.git
   cd keyvault
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure the environment:**
   ```bash
   cp .env.example .env.local
   ```
   *Update `.env.local` with your database and authentication provider details.*

4. **Start the development server:**
   ```bash
   npm run start:dev
   ```

---

## 📚 API Documentation

KeyVault Core features interactive API documentation powered by **Swagger**. 

Once the development server is running, navigate to:
👉 `http://localhost:3000/docs`

Here you can explore all available REST endpoints, required authentication headers, and detailed request/response schemas.

---

## 🤝 Contributing

We welcome contributions! For major changes or feature requests, please open an issue first to discuss your ideas with the core team.

---

## ⚖️ License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See the [LICENSE](LICENSE) file for complete details.

**Note on AGPL-3.0:** As a core security infrastructure piece, the AGPL license protects our open-source integrity. Entities offering KeyVault Core as a hosted service must contribute their modifications back to the vibrant community.

---

## 👤 Author

**Favour Orukpe**
- GitHub: [@alphadevking](https://github.com/alphadevking)
- Twitter: [@alphadevking_1](https://twitter.com/alphadevking_1)
