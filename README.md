<h1 align="center">🚀 StarModLauncher</h1>

**StarModLauncher** is a desktop customization application for the official Star Citizen RSI Launcher. It allows users to personalize the launcher's visual appearance with custom themes, colors, backgrounds, and graphical assets.

<p align="center">
  <img src="https://img.shields.io/badge/Version-2.0.1-blue?style=for-the-badge">
  <img src="https://img.shields.io/badge/Electron-33.4.11-191970?style=for-the-badge&logo=electron&logoColor=white">
  <img src="https://img.shields.io/badge/JavaScript-ES6%2B-323330?style=for-the-badge&logo=javascript&logoColor=F7DF1E">
  <img src="https://img.shields.io/badge/Node.js-Runtime-6DA55F?style=for-the-badge&logo=node.js&logoColor=white">
  <img src="https://img.shields.io/badge/License-MIT-green?style=for-the-badge">
</p>



<p align="center">
  <img src="docs/Alleanza_Astrale.png" alt="StarMod Launcher — Alleanza Astrale" width="600">
</p>

<p align="center">
  <img src="docs/Port_Olisar.png" alt="StarMod Launcher — Alleanza Astrale" width="600">
</p>

<p align="center">
  <img src="docs/Pyro.png" alt="StarMod Launcher — Star Kitten Theme" width="600">
</p>

<p align="center">
  <img src="docs/guardian.png" alt="StarMod Launcher — Guardian Theme" width="600">
</p>




---

## ✨ Features

### 🎨 Advanced Theme Editor
- Customize supported launcher UI colors using an integrated color editor.
- Preview theme changes in real time.
- Configure visual elements to create a personalized launcher experience.
- Apply custom themes directly to the RSI Launcher installation.
- Restore the original launcher appearance when needed.

### 🎥 Custom Backgrounds
- Preview video backgrounds directly inside the application.
- Manage custom images and videos for supported theme elements.
- Personalize the launcher's appearance with your own assets.
- Preview visual changes before applying them.

### 🧩 Plugin System
- Extend the application through a dedicated plugin system.
- Organize custom extensions and their associated resources.
- Support additional customization possibilities without having to integrate every feature directly into the core application.

### 🚀 StarMod Loader
- Dedicated functionality for managing and loading supported StarMod content.
- Integration with the application's customization workflow.

### 📂 Asset Management
- Import and manage custom images, videos, and audio files.
- Organize assets used by themes and supported extensions.
- Save customized resources locally for reuse.
- Work with supported local assets through the application's interface.

### 🌍 Multilingual Interface
StarModLauncher supports the following languages:

- 🇬🇧 English
- 🇮🇹 Italian
- 🇫🇷 French
- 🇪🇸 Spanish
- 🇩🇪 German
- 🇵🇱 Polish
- 🇵🇹 Portuguese
- 🇷🇺 Russian
- 🇨🇳 Chinese

### 🖥️ Desktop Experience
- Built with Electron.
- Modernized interface and smoother transitions.
- Improved theme customization workflow.
- Automatic RSI Launcher path detection where supported.
- Integrated launcher customization and update-related functionality.

---


## 🛠️ Installation

1. Open the [Releases](https://github.com/Passluk00/StarModLauncher-App/releases) page.
2. Download the installer or packaged application available for your operating system.
3. Run the application and follow the installation instructions.
4. Launch StarModLauncher and configure your preferred theme.

> **Important:** Back up your RSI Launcher installation and customized assets before applying modifications. Launcher updates may overwrite modified files or require themes to be reapplied.

---

## 💻 Development

### Requirements

- [Node.js](https://nodejs.org/) and npm
- Git
- Windows for the Windows-specific packaging workflow
- An installed RSI Launcher for testing launcher integration

### Run locally

Clone the repository:

```bash
git clone https://github.com/Passluk00/StarModLauncher-App.git
cd StarModLauncher-App
```

Install dependencies:

```bash
npm install
```

Start the application:

```bash
npm start
```

### Build the application

```bash
npm run build
```

The packaged application and build artifacts are generated according to the configuration in `package.json`.

---

## 🤝 Contributing

Contributions, bug reports, feature requests, and new theme ideas are welcome.

1. Fork the repository.
2. Create a feature branch:

   ```bash
   git checkout -b feature/AmazingFeature
   ```

3. Commit your changes:

   ```bash
   git commit -m "feat: add AmazingFeature"
   ```

4. Push your branch:

   ```bash
   git push origin feature/AmazingFeature
   ```

5. Open a Pull Request describing your changes.

When contributing, please keep changes focused, follow the existing project structure, and test launcher integration before submitting a pull request.

---

## 🐛 Bug Reports and Feature Requests

If you encounter a problem or have an idea for improving StarModLauncher, open an issue in the [GitHub repository](https://github.com/Passluk00/StarModLauncher-App/issues).

When reporting a bug, include:
- The StarModLauncher version.
- Your operating system.
- Steps to reproduce the issue.
- Expected and actual behavior.
- Relevant screenshots or logs, if available.

---

## 🛡️ License

StarModLauncher is distributed under the **MIT License**. See the [LICENSE](LICENSE) file for details.

---

## ⚠️ Disclaimer

StarModLauncher is an independent community project and is **not affiliated with, endorsed by, or sponsored by Cloud Imperium Games or Roberts Space Industries**.

Star Citizen and RSI Launcher are trademarks of their respective owners. This project is intended for customization and community use. Compatibility may change when the official launcher is updated.

<p align="center">
  <img src="src/assets/community-logo.png" alt="StarModLauncher Community Logo" width="300">
</p>

<p align="center">
  <strong>Built by the community, for the community.</strong>
</p>
