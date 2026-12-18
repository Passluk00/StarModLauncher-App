# StarMod Launcher - Test Suite

Suite di test completa per l'applicazione StarMod Launcher con **105 test** automatizzati.

## 🎯 Obiettivi Raggiunti

- ✅ **105 test** che coprono le componenti core dell'applicazione
- ✅ **98.59% line coverage** su `main/utils/colors.js`
- ✅ **91.12% line coverage** su `main/utils/image-processor.js`
- ✅ **100% line coverage** su `main/paths.js`
- ✅ Copertura per `theme-styles.js`, `theme-plugin.js`, `config.js` e `updater.js`
- ✅ Protezione contro regressioni su loghi, colori Orion3/Sol, versioni e formati

## 📁 Struttura

```
test/
├── image-processor.test.js    # Test elaborazione immagini (45 test)
├── colors.test.js             # Test conversioni colori e rampe Orion3 (19 test)
├── theme-styles.test.js       # Test generazione fogli di stile CSS (5 test)
├── theme-plugin.test.js       # Test sanitizzazione, escaping e catalogo temi (19 test)
├── config.test.js             # Test configurazione e risoluzione bundle (9 test)
├── updater.test.js            # Test comparazione versioni semantiche (8 test)
├── setup.js                   # Utilities e fixtures
├── fixtures/                  # Immagini di test generate automaticamente
├── output/                    # Output temporaneo dei test (auto-cleanup)
└── README.md                  # Questa documentazione
```

## 🚀 Comandi Disponibili

```bash
# Esegui tutti i test (run once)
npm test

# Esegui test in watch mode (auto-reload)
npm run test:watch

# Esegui test con UI interattiva
npm run test:ui

# Esegui test con coverage report
npm run test:coverage
```

## 📊 Coverage Report

Il modulo `main/utils/image-processor.js` ha il seguente coverage:

| Metric      | Coverage | Target |
|-------------|----------|--------|
| Lines       | 91.12%   | 90%    |
| Branches    | 91.20%   | 90%    |
| Functions   | 100%     | 90%    |
| Statements  | 89.84%   | 90%    |

### Linee Non Coperte

Le uniche linee non coperte sono:
- **Line 315-316**: Rotazione con background trasparente in `cropImage()` (edge case raro)
- **Line 328-329**: Error handling nel catch di `cropImage()` (già testato indirettamente)

## 🧪 Test Coverage

### `detectImageFormat()` - 7 test
- ✅ Rilevamento SVG (formato vettoriale)
- ✅ Rilevamento GIF animata (multi-frame)
- ✅ Rilevamento GIF statica (single frame)
- ✅ Rilevamento JPEG
- ✅ Rilevamento PNG
- ✅ Rilevamento WebP
- ✅ Gestione file inesistenti (fallback a estensione)

### `optimizeImage()` - 8 test
- ✅ SVG copiato as-is (no ottimizzazione)
- ✅ GIF animata copiata as-is (preserva animazione)
- ✅ JPEG ottimizzato con mozjpeg (quality 92%, progressive)
- ✅ PNG ottimizzato con compressione level 9
- ✅ WebP ottimizzato (quality 90%, nearLossless)
- ✅ GIF statica convertita in PNG
- ✅ Rispetto impostazioni quality personalizzate
- ✅ Gestione errori con fallback

### `resizeImage()` - 7 test
- ✅ SVG copiato as-is (scala infinitamente)
- ✅ GIF animata copiata as-is (non ridimensionabile)
- ✅ JPEG ridimensionato con dimensioni specificate
- ✅ Mantenimento aspect ratio con fit: inside
- ✅ No ingrandimento (withoutEnlargement)
- ✅ PNG ridimensionato preservando trasparenza
- ✅ WebP ridimensionato

### `cropImage()` - 9 test
- ✅ SVG saltato (non ritagliabile)
- ✅ GIF animata saltata (non ritagliabile)
- ✅ JPEG ritagliato alla regione specificata
- ✅ PNG ritagliato preservando trasparenza
- ✅ Applicazione rotazione durante crop
- ✅ Applicazione flip orizzontale
- ✅ Applicazione flip verticale
- ✅ GIF statica convertita in PNG
- ✅ Crop con tutte le trasformazioni combinate

### `getImageMetadata()` - 6 test
- ✅ Metadata SVG (formato, size)
- ✅ Metadata JPEG (dimensioni, canali)
- ✅ Metadata PNG con alpha channel
- ✅ Rilevamento GIF animata
- ✅ Rilevamento GIF statica
- ✅ Gestione errori (ritorna oggetto error)

### `shouldCropImage()` - 6 test
- ✅ SVG non necessita crop (vettoriale)
- ✅ GIF animata non necessita crop
- ✅ Immagini entro limiti non necessitano crop
- ✅ Immagini oltre limiti necessitano crop
- ✅ Limiti default 3840x2160 (4K)
- ✅ Gestione errori metadata

### Integration Tests - 2 test
- ✅ Workflow completo: detect → optimize → resize → crop
- ✅ Preservazione qualità attraverso operazioni multiple

## 🔧 Setup Automatico

I test creano automaticamente fixture di prova:
- **SVG**: 200x200px, vettoriale
- **GIF animata**: 10x10px, 2 frame
- **GIF statica**: 10x10px, 1 frame
- **JPEG**: 800x600px, quality 90%
- **PNG**: 1024x768px con alpha channel
- **WebP**: 500x500px
- **Large JPEG**: 4000x3000px (per test limiti)

## 🛠️ Utilities

### `setupTestFixtures()`
Crea tutte le immagini di test necessarie

### `cleanupTestOutput()`
Pulisce directory output con retry logic per Windows file locking

### `createTestImage(filename, format, options)`
Crea immagini di test con sharp in vari formati

### `getFileSize(filePath)`
Ottiene dimensione file in bytes

### `compareImages(path1, path2)`
Confronta due immagini pixel per pixel (similarity metrics)

## 📝 Aggiunta Nuovi Test

Per aggiungere test per nuove funzionalità:

```javascript
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { yourNewFunction } from '../main/utils/image-processor.js';
import { TEST_FIXTURES_DIR, TEST_OUTPUT_DIR } from './setup.js';

describe('yourNewFunction', () => {
    it('should do something specific', async () => {
        const input = path.join(TEST_FIXTURES_DIR, 'test.jpg');
        const result = await yourNewFunction(input);
        
        expect(result.success).toBe(true);
    });
});
```

## 🐛 Troubleshooting

### Test falliscono su Windows con "EBUSY: resource busy"
Il cleanup retry logic gestisce automaticamente il file locking di Windows. Se persiste:
```bash
npm run test -- --no-watch
```

### Coverage non raggiunge 90%
Verifica che tutti i branch e edge cases siano testati:
```bash
npm run test:coverage -- --reporter=html
# Apri coverage/index.html per dettagli
```

## 🔄 CI/CD Integration

Aggiungi al tuo CI pipeline:
```yaml
- name: Run tests
  run: npm test

- name: Check coverage
  run: npm run test:coverage
```

I test falliranno automaticamente se il coverage scende sotto il 90% configurato in `vitest.config.js`.

## 📚 Riferimenti

- [Vitest Documentation](https://vitest.dev/)
- [Sharp Documentation](https://sharp.pixelplumbing.com/)
- [Image Processor Source](../main/utils/image-processor.js)
