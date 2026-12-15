# HarmoniQ · JavaScript

[![Pruebas](https://github.com/AntonioNog/HarmoniQ-JavaScript/actions/workflows/test.yml/badge.svg)](https://github.com/AntonioNog/HarmoniQ-JavaScript/actions/workflows/test.yml)

[Python](https://github.com/AntonioNog/HarmoniQ-Python) · [C++](https://github.com/AntonioNog/HarmoniQ-CPP) · [JavaScript](https://github.com/AntonioNog/HarmoniQ-JavaScript) · [Swift](https://github.com/AntonioNog/HarmoniQ-Swift)

SDK de módulos ES para Node.js 18 o posterior. El simulador local funciona sin credenciales ni dependencias adicionales.

```sh
npm test
```

Desde la raíz, guarda este ejemplo como `bell.mjs` y ejecuta `node bell.mjs`.

```js
import * as hq from './src/index.js';
const sim = hq.local({seed: 42});
const run = await sim.run(hq.QuantumCircuit.bell(), {shots: 1024});
console.log(String(run.counts));
```

## Formato nativo · [HQC 1](HQC.md)

Guarda el circuito en **.hqc** para editarlo como texto o en **.hqcj** para intercambiar JSON. Ambas opciones conservan las posiciones de la rejilla. No requieren OpenQASM ni un servicio remoto. La exportación OpenQASM sigue disponible para herramientas externas.

## Instalación

```bash
npm install github:AntonioNog/HarmoniQ-JavaScript
```

## Tres formas de empezar

```js
const q = await hq.connect({ apiKey: 'qk_live_…' });       // API key, se valida sin costo
const q = await hq.signIn({ email: '…', password: '…' });   // sesión
const sim = hq.local({ seed: 42 });                         // simulador, sin red ni costo
```

`connect` valida la clave contra `/api-keys/calculate-credits`, que cotiza pero
no cobra. El simulador local implementa la misma interfaz que el cliente, así
que el mismo código corre en los dos.

## Circuitos

```js
const c = new hq.QuantumCircuit(3)
  .h(0)
  .cx(0, 1)
  .ry(2, Math.PI / 3)
  .ccx(0, 1, 2)
  .measureAll();

console.log(c.diagram());
console.log(hq.toOpenQASM(c));
```

```
q0 ├──H────●────●──┤
q1 ├───────X────●──┤
q2 ├─RY─────────X──┤
meas: 0,1,2
```

Compuertas: `i x y z h s t sdg tdg sx sxdg`, rotaciones `rx ry rz phase u`,
de varios cúbits `cx cz cphase ccx swap rxx rzz`, y `barrier reset measure
measureAll hAll controlled`.

Circuitos listos: `QuantumCircuit.bell()`, `.ghz(n)`, `.qft(n)`, `.uniform(n)`.

Convención de bits: **el cúbit 0 es el carácter de más a la izquierda**. En 3
cúbits, `X(0)` da `100`.

## Resultados

```js
const { counts } = await sim.run(hq.QuantumCircuit.ghz(3), { shots: 4096 });

counts.probability('000');  // 0.502
counts.mostLikely;          // '000'
counts.marginal([0, 1]);    // traza fuera el cúbit 2
counts.expectationZ(0);     // ⟨Z₀⟩
counts.parity;              // ⟨Z⊗Z⊗Z⟩
counts.entropy;             // entropía de Shannon en bits
console.log(counts.histogram());
```

## Simulador local

Dos motores. Sin ruido usa vector de estado (hasta 22 cúbits); con ruido pasa a
matriz de densidad (hasta 10).

```js
const sim = hq.local({ seed: 7 });

sim.statevector(c).bloch(0);                       // vector de Bloch
sim.densityMatrix(c, noise).purity;                // tr(ρ²)
await sim.run(c, { options: new hq.RunOptions({ shots: 1024, noise }) });
```

### Ruido

```js
const noise = new hq.NoiseModel({
  depolarizingSingle: 0.001,
  depolarizingTwo: 0.01,
  dephasing: 0.002,
  amplitudeDamping: 0.0005,
  readoutError: 0.015,
});
```

Cada canal cumple su fórmula analítica, verificado en las pruebas:
despolarizante con p = 3/4 da el estado máximamente mezclado; desfase deja
⟨X⟩ = 1 − 2p; amortiguamiento deja P(1) = 1 − γ.

Los parámetros físicos de la plataforma (`temperature`,
`magneticFieldStability`, `laserIntensityNoise`) se traducen a un modelo de
ruido mediante `NoiseModel.trappedIon(...)`, con una calibración ajustable:

```js
new hq.RunOptions({ shots: 1024, temperature: 0.5, magneticFieldStability: 0.98 });
```

Esa traducción es una convención de HarmoniQ, calibrable pero **no idéntica
número por número al backend**. Para resultados comparables con el hardware,
ejecuta en remoto.

## HQC, el formato nativo

HQC es el formato propio de HarmoniQ para guardar, compartir y editar
circuitos. Dos superficies del mismo modelo, las dos **sin pérdida**: texto
(`.hqc`) para leer y editar a mano, JSON (`.hqcj`) para la web y las APIs. La
especificación está en [HQC.md](HQC.md).

```js
import { writeFileSync, readFileSync } from 'node:fs';

const text = hq.toHqc(hq.QuantumCircuit.bell(), { run: new hq.RunOptions({ shots: 1024 }) });
writeFileSync('bell.hqc', text);
```

```
harmoniq 1
circuit "Bell" qubits 2 clbits 2

h       q0 @0,0
cx      q0 -> q1 @1,0
measure q0 q1 -> c0 c1

run shots=1024 basis=Z method=auto priority=normal
```

Y de vuelta:

```js
const documento = hq.fromHqc(readFileSync('bell.hqc', 'utf8'));
documento.circuit;   // el circuito, con su rejilla intacta
documento.run;       // RunOptions { shots: 1024, … }
```

El JSON lleva el mismo contenido, para la plataforma y el compositor:

```js
hq.toHqcJson(hq.QuantumCircuit.bell());   // y hq.fromHqcJson(texto)
```

### Qué carga HQC que OpenQASM 2.0 no puede

| | OpenQASM 2.0 | HQC 1 |
|---|---|---|
| Rejilla del compositor (columna, fila) | no | sí |
| Parámetros de ruido | no | sí |
| Configuración de ejecución (disparos, base, servicio, semilla) | no | sí |
| Metadatos | no | sí |
| Vocabulario completo (`cxx`, `rccx`, `rc3x`, `cmult`, `phase_disk`, `q`) | no | sí |
| Lectura, no solo escritura | no la implementamos | sí |
| Ángulos que vuelven idénticos al doble original | no garantizado | sí |

Lo que HQC **no** mejora es la interoperabilidad: OpenQASM lo lee todo el
mundo y eso es efecto de red, no una propiedad del diseño. Por eso la
exportación a OpenQASM se queda, marcada como lo que es: un puente de salida
hacia Qiskit, Cirq o tket.

### Garantías, verificadas

- **Round-trip exacto.** Compuertas, controles, ángulos, mediciones y rejilla
  vuelven idénticos. Los ángulos, bit a bit: comprobado con 50 010 valores,
  subnormales y extremos incluidos.
- **El mismo archivo en los cuatro lenguajes**, byte por byte, en las dos
  superficies. Por eso la serialización JSON está definida en la
  especificación y no delegada a la librería del lenguaje: si se delegara,
  Python escribiría `1.0` donde JavaScript escribe `1`.
- **Cada puerto lee el archivo de los otros tres** y lo reescribe idéntico.
- **Errores con línea y columna.** Un archivo mal formado nunca produce un
  circuito a medias: o sale completo, o sale un error.

## Viaje redondo con el compositor

```js
const stored = await q.circuitsSave(c, 'Mi circuito');
const back = await q.circuitsLoad(stored.id);   // vuelve como QuantumCircuit
await q.run(back.x(0), { shots: 512 });         // y se puede seguir editando
```

Se conservan compuertas, parámetros, mediciones y la rejilla (columna y fila),
así que el circuito se ve igual en el compositor web.

## Diagnóstico

```js
const report = await q.diagnose();
console.log(report.report);
```

```
┌─ Diagnóstico de HarmoniQ 1.0.0
│  backend      PlanQ (https://api-planq.dev.com.pro)
│  credencial   apiKey(qk_live_abc…)
├─
│  ✓ Credencial     API key aceptada  (284 ms)
│  ✓ Orden de bits  coincide con el simulador local (cúbit 0 a la izquierda: 10)
├─
│  Todo en orden: la librería habla bien con el backend
└─
```

La revisión de orden de bits es la que más importa: un desacuerdo ahí invierte
en silencio todos los resultados asimétricos.

## Registro

```js
const q = await hq.connect({ apiKey: '…', logLevel: hq.LogLevel.DEBUG });
```

Niveles: `SILENT WARNING INFO DEBUG TRACE`. Las credenciales nunca se imprimen,
y hay una prueba que lo verifica.

```
✓ [ejecución] circuito ejecutado
    estado        completed
    duración      412 ms
    resultados    00 51% · 11 49%
    trabajo       4821
```

## Errores

Cada error trae una sugerencia accionable en `hq.hintFor(error)`:
`InvalidAPIKey`, `InsufficientCredits`, `Forbidden`, `NotFound`,
`InvalidRequest`, `RateLimited`, `ServerError`, `TransportError`,
`MissingCredential`, más los de circuito (`TooManyQubits`, `RepeatedQubit`,
`WrongAngleCount`, `UnsupportedInQASM`…). Los 5xx y los 429 se reintentan solos
con retroceso exponencial.

## Pruebas

```bash
node --test test/*.test.js
```

124 pruebas: física del simulador contra valores analíticos, round-trip y
errores de HQC, contrato de
serialización con el servidor, viaje redondo del compositor, mapeo de errores y
redacción de credenciales.

## Límites, sin adornos

- HQC no mejora la interoperabilidad y no pretende hacerlo: OpenQASM lo lee
  todo el ecosistema y eso es efecto de red. El puente a OpenQASM sigue ahí, y
  sigue siendo solo de salida: no hay lector de OpenQASM en ninguno de los
  cuatro puertos.
- Los ángulos parametrizados por nombre (`ry q0 angle=theta`) están reservados
  para HQC 2. La versión 1 los rechaza; no están implementados y no se simula
  que lo estén.
- El simulador es un vector de estado denso: 22 cúbits sin ruido, 10 con ruido.
  No hay ventaja cuántica aquí, es álgebra lineal.
- Su aleatoriedad es pseudoaleatoria (`mulberry32`), reproducible con semilla,
  no apta para criptografía.
- El modelo de ruido de iones atrapados es una convención de HarmoniQ.
- La API no expone consulta de estado de trabajos, así que `jobsSubmit` entrega
  el id pero la librería no inventa un sondeo.
- La convención de orden de bits está verificada contra el simulador local;
  `diagnose()` la verifica contra el servidor.

---

© 2026 José Antonio Noguerón Méndez. HarmoniQ es independiente del proveedor;
PlanQ viene configurado como backend por omisión.
