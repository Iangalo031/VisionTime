# VisionTime Phase 10 — Metadata Display Hotfix

This hotfix changes only the Audit Logs metadata panel styling. It gives the panel a light background with readable dark text in light mode, while retaining readable light text in dark mode.

No Neon SQL migration and no environment-variable changes are required.

## Install using Windows CMD

1. Stop `npm run dev` with `Ctrl+C`.
2. Extract this ZIP into the VisionTime project:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
tar -xf "%USERPROFILE%\Downloads\VisionTime_Phase10_Metadata_Display_Hotfix.zip" -C .
```

3. Start the website again:

```bat
npm run dev
```

4. Open **Audit Logs**, expand **Metadata**, and perform a hard refresh with `Ctrl+F5` if the old colors are still cached.
