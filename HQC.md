# HQC — HarmoniQ Circuit, versión 1

Formato nativo de HarmoniQ para guardar, compartir y editar circuitos
cuánticos. Dos serializaciones del mismo modelo:

- **`.hqc`** — texto, pensado para leerse, editarse a mano y revisarse en un
  diff.
- **`.hqcj`** — JSON, pensado para la web y las APIs.

Las dos son **sin pérdida**: un circuito que pasa por cualquiera de ellas y
vuelve es idéntico al original, compuerta por compuerta, ángulo por ángulo y
celda por celda de la rejilla.

Este documento es la referencia única: los cinco puertos (Swift, Python,
JavaScript, C++, Kotlin) implementan exactamente esto y producen el mismo
archivo byte por byte para el mismo circuito, en las dos superficies. Está verificado con un
corpus compartido y con 50 010 ángulos de prueba, incluidos subnormales y
extremos; además, cada puerto lee el archivo escrito por los otros cuatro y lo
reescribe idéntico.

Hay una asimetría deliberada: Swift tipa la base, el método, la prioridad y el
espacio de trabajo como enumeraciones y UUID, así que rechaza valores fuera de
los que la plataforma define, mientras que los otros tres aceptan texto libre.
Un archivo escrito desde cualquiera de ellos con un valor inventado se lee en
los tres pero no en Swift, que informa el valor que no reconoce.

## Por qué existe

HarmoniQ también exporta a OpenQASM 2.0, y lo seguirá haciendo como puente
hacia el resto del ecosistema. Pero OpenQASM 2.0 no puede cargar varias cosas
que la plataforma sí tiene:

| | OpenQASM 2.0 | HQC 1 |
|---|---|---|
| Rejilla del compositor (columna, fila) | no | sí |
| Mediciones a bits clásicos concretos | sí | sí |
| Parámetros de ruido | no | sí |
| Configuración de ejecución (disparos, base, servicio, semilla) | no | sí |
| Metadatos (nombre, descripción, autor) | nombre no | sí |
| Vocabulario completo de la plataforma (`cxx`, `rccx`, `rc3x`, `cmult`, `phase_disk`, `q`) | no | sí |
| Lectura, no solo escritura | no la implementamos | sí |
| Ángulos que vuelven idénticos al doble original | no garantizado | sí |

Lo que HQC **no** mejora es la interoperabilidad: OpenQASM lo lee todo el
mundo y eso es efecto de red, no una propiedad del diseño. Por eso el puente
se queda.

## Modelo

Un archivo HQC describe un circuito y, opcionalmente, cómo ejecutarlo:

- **circuito**: número de cúbits, número de bits clásicos, nombre.
- **compuertas colocadas**: tipo, cúbits objetivo, cúbits de control, ángulos,
  y su posición en la rejilla (columna, fila).
- **mediciones**: qué cúbits van a qué bits clásicos.
- **metadatos** (opcional): pares de texto libre.
- **ejecución** (opcional): disparos, base, método, prioridad, servicio,
  semilla, espacio de trabajo.
- **ruido** (opcional): los cinco canales del modelo local.

Convención de bits, igual que en toda la librería: **el cúbit 0 es el carácter
de más a la izquierda** en los resultados.

## Texto (`.hqc`)

Orientado a líneas. Una sentencia por línea. Las líneas vacías se ignoran y
`#` inicia un comentario hasta el fin de línea. La codificación es UTF-8.

### Cabecera

La primera línea con contenido debe ser:

```
harmoniq 1
```

Un lector de la versión 1 que encuentre otro número **falla con un mensaje
claro** en vez de adivinar. Así un archivo del futuro no se lee a medias en
silencio.

### Circuito

```
circuit "Bell" qubits 2 clbits 2
```

El nombre entre comillas es opcional; `clbits` también (por omisión vale lo
mismo que `qubits`). Debe aparecer exactamente una vez, después de la cabecera
y antes de cualquier compuerta.

### Compuertas

```
<tipo> [control... ->] objetivo... [angle=<ángulo> | angles=<á>,<á>,<á>] [@<columna>,<fila>]
```

Los cúbits se escriben `q0`, `q1`, … Lo que está a la izquierda de `->` son
controles; lo que está a la derecha, objetivos. Sin flecha, todo son objetivos.

```
h       q0 @0,0
cx      q0 -> q1 @1,0
ry      q2 angle=pi/3 @0,2
u       q0 angles=0.2,0.4,0.6 @2,0
cxx     q0 q1 -> q2 @3,0
swap    q0 q1 @4,0
barrier @5,0
```

Solo se alinea el nombre de la compuerta, a un ancho fijo. El resto no se
alinea a propósito: si se alineara a la línea más larga, cambiar un ángulo
reflowearía el archivo entero y el diff dejaría de ser legible.

Las compuertas controladas se escriben como la compuerta base más sus
controles, tal como las guarda la plataforma: `cz(0,1)` se escribe `z q0 -> q1`
y `cphase(0,1,θ)` se escribe `p q0 -> q1 angle=θ`. Las excepciones son `cx` y
`cxx`, que el motor nombra así por su cuenta.

`@columna,fila` es opcional al leer: si falta, la compuerta se coloca sola,
como al construir el circuito en código. Al escribir siempre se incluye, que
es lo que conserva el dibujo del compositor.

`angle=` se acepta cuando hay un solo ángulo y `angles=` para varios; al
escribir se usa `angle=` para uno y `angles=` para tres.

### Mediciones

```
measure q0 -> c0
measure q0 q1 -> c0 c1
```

Los bits clásicos se escriben `c0`, `c1`, … El número de cúbits y de bits
tiene que coincidir.

### Metadatos, ejecución y ruido

```
meta  author="Antonio" description="demostración"
run   shots=1024 basis=Z method=auto priority=normal service="Curiosity" seed=7
noise depolarizing1=0.001 depolarizing2=0.01 dephasing=0.002 damping=0.0005 readout=0.015
```

Las tres son opcionales y cada una puede aparecer a lo sumo una vez. Las
claves desconocidas son un error, no se ignoran: así una errata se ve en vez
de perderse.

### Ángulos

Se aceptan tres formas:

- decimal: `0.5235987755982988`, `-1.25`, `3e-4`
- múltiplos de π: `pi`, `-pi`, `pi/3`, `3*pi/4`, `-5*pi/16`
- cero: `0`

Al escribir, un ángulo que sea múltiplo exacto de π/n con n en
{1, 2, 3, 4, 6, 8, 12, 16} se escribe en notación de π, porque se lee mejor.
Cualquier otro se escribe con el decimal más corto que **vuelve al mismo doble
exacto**, no redondeado al imprimir. Eso hace que el round-trip sea exacto bit
a bit, no aproximado.

### Ejemplo completo

```
harmoniq 1
circuit "Bell" qubits 2 clbits 2

h       q0 @0,0
cx      q0 -> q1 @1,0
measure q0 q1 -> c0 c1

run shots=1024 basis=Z method=auto priority=normal
```

## JSON (`.hqcj`)

El mismo modelo, con las claves en `camelCase`:

```json
{
  "harmoniq": 1,
  "circuit": {
    "name": "Bell",
    "qubits": 2,
    "clbits": 2,
    "gates": [
      {
        "kind": "h",
        "targets": [0],
        "column": 0,
        "row": 0
      },
      {
        "kind": "cx",
        "targets": [1],
        "controls": [0],
        "column": 1,
        "row": 0
      }
    ],
    "measurements": [
      {
        "qubits": [0, 1],
        "clbits": [0, 1]
      }
    ]
  }
}
```

`controls`, `angles`, `name`, `measurements`, `meta`, `run` y `noise` se omiten
cuando están vacíos.

La serialización está **definida aquí**, no delegada a la librería JSON de cada
lenguaje: si se delegara, Python escribiría `1.0` donde JavaScript escribe `1`
y los archivos dejarían de ser idénticos. Las reglas son:

- UTF-8, sangría de dos espacios, saltos `\n` y un salto final.
- Cada miembro de un objeto en su propia línea. Los arreglos de escalares van
  en una sola línea (`[0, 1]`); los de objetos, expandidos.
- Números: los enteros sin punto decimal; el resto, el decimal más corto que
  vuelve al mismo doble.
- Cadenas: se escapan `"`, `\` y los caracteres de control; el resto va como
  UTF-8 literal.
- El orden de los miembros es el de esta especificación, no alfabético.

## Qué **no** es HQC

El formato con el que la plataforma guarda circuitos en
`POST /backends/circuits` es otro: usa `snake_case` (`num_qubits`,
`num_classical_bits`, `is_private`) y anida los parámetros en
`parameters.theta`. Ese es el contrato con el servidor y HQC no lo toca; el
viaje redondo con el compositor sigue funcionando igual.

## Errores

Un lector de HQC informa **línea y columna** de lo que no entendió, y qué
esperaba. Un archivo mal formado nunca produce un circuito a medias: o se
obtiene el circuito completo, o un error.

## Reservado para la versión 2

Identificadores en lugar de números en los ángulos (`ry q0 angle=theta`) para
circuitos parametrizados. La versión 1 los rechaza; no están implementados y
no se simula que lo estén.
