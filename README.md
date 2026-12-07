# 🌍 Mappiq — Your World. Your Way.

**Mappiq** is an interactive 3D personal map and smart navigation web application designed to make exploring places and navigating routes more intuitive.

Explore your world through an immersive map experience powered by modern web technologies.

## ✨ Features

- 🗺️ **Interactive 3D Map** — Explore maps with a 3D visual experience.
- 📍 **Live Location** — View and track your current location using GPS.
- 🧭 **Smart Navigation** — Find routes and compare available route options.
- 🚦 **Traffic Information** — Visualize traffic conditions on the map.
- 📌 **My Places** — Save and access your favourite places.
- ☀️ **Weather Information** — View weather information for locations.
- 🚶 **Walking Directions** — Explore routes for walking.
- 🎙️ **Voice Guidance** — Experience voice-assisted navigation.

## 🛠️ Tech Stack

| Technology | Purpose |
|---|---|
| React | Frontend UI |
| TypeScript | Type safety |
| Vite | Development and build tooling |
| Mapbox GL JS | Interactive maps |
| Three.js | 3D graphics |
| CSS | Styling and animations |

## 🚀 Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/deepali-kumari-iitp/mappiq.git
```

### 2. Navigate to the project

```bash
cd mappiq
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure environment variables

Create a `.env` file in the project root:

```env
VITE_MAPBOX_ACCESS_TOKEN=your_mapbox_access_token
```

Replace `your_mapbox_access_token` with your own Mapbox access token.

**Important:** Never commit your `.env` file or expose private credentials.

### 5. Start the development server

```bash
npm run dev
```

Open the local URL displayed in your terminal.

### 6. Build for production

```bash
npm run build
```

## 📁 Project Structure

```text
mappiq/
├── public/
├── src/
│   ├── assets/
│   ├── App.tsx
│   ├── App.css
│   ├── MapPage.tsx
│   ├── index.css
│   └── main.tsx
├── .gitignore
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## 🔐 Environment Variables

| Variable | Description |
|---|---|
| `VITE_MAPBOX_ACCESS_TOKEN` | Mapbox public access token used by the map |

## 👩‍💻 Author

**Deepali Kumari**

GitHub: [@deepali-kumari-iitp](https://github.com/deepali-kumari-iitp)

## 📄 License

This project is currently available for learning and personal development.

---

<p align="center">
  **Mappiq — Your World. Your Way.** 🌍
</p>
