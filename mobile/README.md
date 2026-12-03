# SportStockAI — Aplicación Móvil (Flutter)

Aplicación móvil nativa orientada al **Encargado de Tienda** para control de stock crítico, semáforo de disponibilidad, registro de ventas y confirmación de conteos en góndola con escáner de código de barras.

## Estructura del Proyecto

```text
mobile/
├── analysis_options.yaml
├── pubspec.yaml
├── lib/
│   ├── core/
│   │   ├── constants/app_colors.dart
│   │   └── theme/theme_controller.dart
│   ├── features/
│   │   └── inventory/
│   │       ├── data/inventory_api_service.dart
│   │       ├── domain/models/store_item.dart
│   │       └── presentation/
│   │           └── screens/
│   │               ├── barcode_scanner_screen.dart
│   │               └── store_home_screen.dart
│   └── main.dart
└── test/
    └── store_item_test.dart
```

## Generación de Proyectos Nativos (Android e iOS)

El repositorio mantiene únicamente el código Dart compartido (`lib/` y `test/`) sin artefactos binarios generados. Antes de compilar un binario nativo, genere los directorios `android/` e `ios/`:

```bash
cd mobile
flutter create --platforms=android,ios --org cl.sportstock .
flutter pub get
```

### Permisos de Cámara Requeridos (`mobile_scanner`)

- **Android** (`android/app/src/main/AndroidManifest.xml`, antes de `<application>`):

```xml
<uses-permission android:name="android.permission.CAMERA" />
```

- **iOS** (`ios/Runner/Info.plist`, dentro de `<dict>`):

```xml
<key>NSCameraUsageDescription</key>
<string>Se requiere acceso a la cámara para escanear códigos de barras de productos SKU.</string>
```

## Ejecución y Pruebas

```bash
cd mobile
flutter analyze --no-fatal-infos
flutter test
flutter run --dart-define=API_URL=https://sportstock-backend.onrender.com/api/v1
```

Para compilar un APK de depuración en Android:

```bash
cd mobile
flutter build apk --debug
```
