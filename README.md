# Bleiben

Stay planner for Android, iOS, and web.

```
Bleiben/
  frontend-next/  Next.js web app — the only web front end (bleiben website, host and admin panels)
  frontend/       Flutter app — the Android and iOS apps
  backend/        Node.js API shared by both
```

**One web app (report WEB-4).** The website is served only by Next.js (`frontend-next/`).
Flutter builds the Android and iOS apps; `flutter run -d chrome` is fine for trying screens
during development, but a Flutter web build is not deployed. New web features go into Next.js;
the two apps share the API, so behaviour stays the same on phone and web.

## Backend

```powershell
cd backend
npm install
npm run dev
```

API: http://localhost:8000/api/health

## Web (Next.js)

See [frontend-next/README.md](frontend-next/README.md).

## Mobile apps (Flutter)

Install the Flutter SDK, then:

```powershell
cd frontend
flutter create . --org com.bleiben --project-name bleiben --platforms=android,ios,web
flutter pub get
flutter run              # a connected Android/iOS device or emulator
```

The Flutter client talks to `http://localhost:8000` on web and iOS, and `http://10.0.2.2:8000` on the Android emulator.
