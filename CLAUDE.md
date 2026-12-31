# Stellar Hacks: Full Orbit

Repo de la entrega para el hackatón **Stellar Hacks: Full Orbit** (Stellar Development Foundation, en DoraHacks). Virtual, tema libre: cualquier cosa que corra sobre Stellar.

Página: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail

El detalle (ideas del organizador, recursos con enlaces, reglas) está en [docs/hackathon.md](docs/hackathon.md). Léelo antes de proponer una idea o elegir una dependencia.

## Estado

- **Idea:** **Postpaid** es un depósito en garantía en Stellar que se libera con un correo firmado (zkEmail). Es un motor general: cada depósito define quién aprueba y el asunto exigido. El vuelo y el concierto son ejemplos.
- **Nombres:** los habituales. En inglés, escrow, deposit, approver, receiver, milestone, release y refund; en español, depositar en garantía, hito, liberar y reembolsar. La red se llama testnet, no «red de prueba». No se inventan otros.
- **Personas:** cada una tiene un solo nombre en español: quien paga, quien aprueba y quien recibe. No se usa beneficiario, aprobador ni cobrar; una prueba lo revisa. Cada persona tiene su página (`#/deposit`, `#/approve`, `#/escrow`) y su primera frase dice quién es.
- **Funciona en testnet (2026-12-24):** quien paga escribe el correo de quien aprueba y el de quien cobra, describe uno o varios hitos (cada uno con su monto, su asunto y su fecha), firma una sola vez y recibe un enlace. Quien recibe abre el enlace, elige su billetera y la confirma con un correo ya escrito. Quien aprueba envía otro. Los dos van al buzón `pay@postpaid.suchima.com`, que hace la prueba ZK y paga solo: nadie descarga nada. Solo vale un correo enviado después del depósito y antes del plazo; hay una semana más para cobrar y luego se puede reembolsar. La web está en inglés y español. Identificadores en [deployments/testnet.json](deployments/testnet.json).
- **Correos privados (2026-12-24):** ninguna dirección ni asunto queda en Stellar, solo huellas con un código secreto por depósito. Los datos legibles viajan en el enlace después de `#`. Lo público: montos, fechas, billeteras y la fecha de cada correo usado.
- **Billetera con huella (2026-12-24):** se crea y se abre con la huella, el rostro o el PIN, con Smart Account Kit de Stellar (sin auditoría, solo testnet). Sirve para pagar, cobrar y enviar, y se abre en otro dispositivo. Las llaves de acceso quedan atadas al dominio y no funcionan en `127.0.0.1`: se usa `localhost`. Probada con una huella real en Brave el 2026-12-27. En un celular real sirve, pero solo con un servicio de llaves de acceso activo (lo dijo quien hizo el proyecto el 2026-12-30); si falla al crearla en un celular, la página lo explica. Si una extensión, como un gestor de contraseñas, se queda con la petición, la página se la pide al navegador directo.
- **Correos ya escritos (2026-12-24):** quien paga recibe dos enlaces para enviar, uno por persona. La web propone un asunto con una referencia única y solo lo muestra si se quiere cambiar. Si aprueba quien paga, elige «Yo» y aprueba desde su propia página, sin pasar por otra. La portada y la demo (`#/demo/me`) también muestran ese caso, con dos personas.
- **Menos pasos para quien paga (2026-12-26):** el depósito son tres preguntas, una abierta a la vez (quién recibe, quién aprueba, cuánto). Al responder, la pregunta se pliega y se puede cambiar. Las personas de depósitos anteriores se eligen con un toque. Un solo botón crea la billetera y deposita. Después sale un solo correo ya escrito con los enlaces de todos.
- **Avisos por correo (encendidos el 2026-12-29):** el buzón le escribe a cada persona con su enlace, una vez por depósito (`web/mailbox/post.ts`), desde `postpaid@codanda.com` con Resend. `MAIL_RELAY` y `MAIL_FROM` están en Doppler (`stellar-hacks-full-orbit`, config `prd`) y se pasan al levantar el contenedor: **si se vuelve a levantar sin ellas, los avisos se apagan** (`/health` dice `links`). Máximo 80 correos al día y 5 por persona. No le escribe a quien paga si también aprueba. Nunca escribe a direcciones simuladas, y las pruebas bloquean los avisos porque usan direcciones que pueden ser de alguien.
- **La billetera se elige una sola vez (2026-12-26):** el buzón guarda el último correo con el que cada persona eligió billetera y lo vuelve a usar en sus siguientes depósitos.
- **Iniciar sesión es opcional (2026-12-26):** es abrir la billetera con la huella (`web/src/account.ts`). Los depósitos quedan cifrados en el buzón y aparecen en otro computador. Si el dispositivo no da el secreto (PRF), todo queda en ese navegador y la página lo dice.
- **Un paso a la vez (2026-12-24):** cada página muestra el camino completo, abre solo el paso actual y tiene un botón principal. La ayuda vive dentro de su paso. Textos cortos, dichos una sola vez.
- **Buzón (2026-12-24):** `web/mailbox/`, en el VPS principal, carpeta `/opt/postpaid`, contenedor `postpaid-mailbox` (puerto 25 y `https://postpaid.suchima.com`). Usa rapidsnark, con hasta 3 de los 4 procesadores: unos 15 segundos por correo desde el 2026-12-31 (antes unos 28). Recibe los datos del enlace y los encabezados de los correos, y los borra al terminar. No puede desviar dinero. Si no responde, la página de quien recibe acepta el archivo del correo y hace la prueba en el navegador. No guarda secretos: su cuenta de testnet la crea él mismo.
- **Funciona en la web pública (2026-12-25):** el recorrido completo de la demo, contra el buzón del VPS. Su procesador no tiene ADX, por eso el `Dockerfile` compila rapidsnark sin esa instrucción y con la aritmética de `web/mailbox/rapidsnark/`: al construir la imagen, `check.cpp` la compara con la original y falla si algo difiere. El correo de internet entra por el puerto 25 del VPS: confirmado con un Gmail real el 2026-12-27.
- **Web pública (2026-12-24):** `https://postpaid-stellar.vercel.app`, proyecto `postpaid-stellar` de Vercel. Se publica desde `web/` con `vercel build --prod && vercel deploy --prebuilt --prod`. Las billeteras con huella quedan atadas a ese dominio.
- **La demo va aparte (2026-12-24):** `#/demo` trae el ejemplo lleno, con personas simuladas y una billetera de prueba. Todo lo simulado vive en la barra oscura de arriba; el servicio nunca la muestra. Los ejemplos pagados también están ahí.
- **Portada (2026-12-24):** un ejemplo animado en cinco escenas (`web/src/scenes.ts`), que se puede pausar.
- **Dibujos (2026-12-29):** `web/src/assets/art`, hechos con Codex (OpenAI ImageGen) y declarados en el README. Son pintura mate como la del cielo, sin contornos ni brillos, y todos salen del mismo molde: el cartero. Cada objeto tiene que poder funcionar de verdad: una sola cerradura en el cofre, una puerta que cierra el buzón. Se usan donde ayudan: el cartero camina mientras se prueba un correo, el cofre abierto aparece al pagar, el buzón en las páginas de error, y las personas en «Cómo funciona» y en los ejemplos de la portada. El cartero es un SVG que mueve piezas pintadas; con menos movimiento activado en el sistema se ve quieto.
- **Fila del buzón (2026-12-30):** la página dice cuántos correos van antes y cuántos minutos faltan. El buzón está partido por tema en `web/mailbox/`: `desk` (recibe), `proofs` (prueba y paga), `books` (seguimiento), `letters` (avisos), `store` (disco), `fees` (lo que paga en Stellar), `emails` y `line`. Todo lo que le pide a Stellar y a la prueba ZK pasa por `outside`, y por eso `web/tests/desk.spec.ts` lo corre sin red, con correos firmados y un servidor de correo local (2026-12-31). `web/tests/mailbox.spec.ts` prueba lo que decide solo.
- **Pruebas en testnet:** el buzón prueba los correos de uno en uno. Por eso `LIVE_TESTNET=1` usa solo dos navegadores a la vez; con más, los recorridos fallan por espera.
- **Quien cobra** también puede ser una dirección o un nombre de Stellar (`ana*lobstr.co`). No puede ser un contrato que se quedaría con el dinero: los de Postpaid y los de cada moneda (`deadEnd` en `web/src/money.ts`; lo revisan la web y el buzón).
- **Nombre:** se llamaba We Regret hasta el 2026-12-24.
- **Contrato vigente:** `CCFRRAVS…`, desplegado el 2026-12-25 con la misma llave de prueba. Su release es `prover-CCFRRAVS`. La web y el buzón se publican a la vez: los dos leen `deployments/testnet.json`.
- **Vigencia (2026-12-30):** Stellar archiva lo que nadie paga por conservar. `circuits/scripts/extend.mjs` extendió 90 días los tres contratos y los ejemplos. Un depósito nuevo dura una semana. El buzón revisa cada hora los que siguen abiertos y paga para que duren 60 días más (`web/mailbox/fees.ts`). Uno ya archivado no se pierde: quien lo use lo recupera en la misma transacción, con una tarifa mayor (probado en testnet con uno de un contrato viejo, `f5c854c4…`, y en las pruebas del contrato).
- **USDC (2026-12-26):** la web deposita, paga y envía en USDC o en XLM (`web/src/money.ts`). Las billeteras normales de Stellar tienen que aceptar USDC antes de recibirlo; la web lo avisa antes de depositar. El USDC de prueba se compra con XLM en el mercado de testnet.
- **Trustless Work (2026-12-26):** se suma a lo nuestro, no lo reemplaza. El contrato `approver` (`CBZF7K5M…`) se pone como approver y release signer en un depósito de Trustless Work, y entonces un correo aprueba y paga cada hito. Página `#/trustless`, con un ejemplo real en testnet. Solo sirve para sus depósitos multi-release V2 con el código de su fábrica de testnet; en mainnet su función cambia. Su repo no tiene licencia: no se copia código.
- **Enfoque (2026-12-31):** hacer seguimiento y pagar por correo, a una persona o a muchas. La portada empieza por ahí. El README y la ficha abren con lo distintivo: un correo libera el dinero y quien aprueba no necesita billetera.
- **Pagar a varias personas y seguimiento (publicado el 2026-12-30):** `#/several` toma una lista (nombre, correo, monto, trabajo), una persona que aprueba y una sola firma: el contrato `together` (`CAXTWFM6…`) abre un depósito normal por persona. El tope es de 30 personas y 3 hitos; con la billetera de huella cupieron 40 con dos hitos en testnet y 45 no. `#/follow-up` es el seguimiento de quien paga (qué se acordó, quién actúa ahora, hasta cuándo, historial con transacciones, lo urgente primero) y `#/approvals` la página de quien aprueba, que recibe un solo aviso con toda la lista. Cada persona necesita su propio correo de aprobación. La demo es `#/demo/several`. Los nombres son «Pagar a varias personas» y «Seguimiento», en general: no se presenta como un programa de premios. Se probó con personas simuladas, también en la web pública con el buzón del VPS.
- **La entrega es un correo normal (publicado el 2026-12-30):** quien recibe contesta el correo de Postpaid (o escribe uno nuevo al buzón), cuenta qué hizo y adjunta sus archivos. Sin entrar a la app y sin códigos en el asunto. El buzón sabe de qué trabajo es por el hilo, por el nombre en el asunto o porque solo hay uno. Guarda el correo entero cifrado (`originals`, 90 días; 14 MB por correo, 60 MB por depósito), escribe su huella en Stellar y le avisa a quien aprueba, que ve el texto y baja los archivos. La página comprueba la firma, el texto y los archivos sin confiar en el buzón (`web/src/delivery.ts`). No mueve dinero ni es obligatoria. No cambió ningún contrato. Probado con dos cuentas reales de Gmail en la web pública el 2026-12-30: una contestó con un archivo (`4bde2d75…`) y la otra aprobó (`ca689013…`, unos 30 segundos); las dos son de la misma persona y el depósito lo hizo un script con una huella simulada. Gmail mandó a Spam el aviso de «está listo» para quien aprueba. Falta Outlook. Las entregas del formato anterior ya se quitaron del buzón.
- **Avisos para quien paga (publicado el 2026-12-30):** los pide con un correo suyo ya escrito y los apaga con otro. Le cuentan lo entregado, lo pagado, lo que vence en tres días y lo que ya puede reembolsar, en un solo hilo y máximo uno cada 15 minutos. Hasta tres personas por pago; antes del 2026-12-31, un fallo ignoraba a la segunda. Desde ese día solo vale un correo que firme el dominio de su dirección: antes, quien tuviera el enlace podía suscribir a otra persona o apagarle los avisos.
- **Un depósito individual tiene el mismo seguimiento que una lista (publicado el 2026-12-30):** a quién le toca, historial y «Recordárselo». El panel de Gmail también muestra lo entregado y recuerda; eso solo se probó con el Gmail simulado.
- **Hilos de correo (publicado el 2026-12-30):** los avisos y recordatorios a una persona sobre el mismo depósito van en un mismo hilo, uno al día como máximo, y al responder se le escribe a la otra persona. El buzón guarda cuándo escribió, no lo que se dice. Gmail los agrupa bien (visto con cuentas reales el 2026-12-30); falta verlo en Outlook, y los recordatorios solo se probaron en un servidor de correo de prueba. El buzón del VPS y la web se publican a la vez: con el buzón viejo, los correos de una lista no llegan a ningún depósito.
- **Contratos:** `postpaid`, `approver`, `together` y `signed-email` (la comprobación del correo, que usan `postpaid` y `approver`).
- **Llave de prueba:** `build/circuit/subject_proof.zkey` y `web/public/prover/` corresponden al contrato desplegado y solo existen en el Mac. Volver a correr `setup.sh keys` crea otra y obliga a desplegar de nuevo.
- **Archivos de la llave:** van en un release de GitHub llamado `prover-<8 primeras letras del contrato>`; `npm run prover` los baja. Con cada contrato nuevo hay que publicar otro, antes de subir `deployments/testnet.json`: `.github/workflows/prover-files.yml` los copia de ahí a GitHub Pages, y la web pública los usa si el buzón no responde.
- **Pruebas automáticas (2026-12-29):** `.github/workflows/tests.yml` corre las de los contratos y las de la web en cada cambio de `main`. La parte web usa `ubuntu-24.04`, porque Playwright no admite la más nueva. Desde el 2026-12-30 también corre las del circuito: lo compila sin la llave, en menos de un minuto. Esa compilación (`--O1`) no sirve para hacer pruebas con la llave: no se guarda en `build/circuit`. Las de testnet se corren a mano.
- **Archivos de la web (2026-12-30):** el formulario de quien paga está en `deposit` (el paso a paso), `form` (las respuestas), `draft` (lo que se guarda en la pestaña), `summary` (el acuerdo en palabras), `funds` (de dónde sale el dinero), `sample` (un correo de quien aprueba), `pay` (el depósito), `person` (un campo que busca a alguien), `milestones` (hitos y asuntos) y `order` (lo que se firma). La página de un depósito, en `escrow`, `page` (lo que sabe), `ledger`, `payer` y `signer`. Los estilos, en `web/src/styles/`, y su orden importa.
- **El formulario sobrevive a una recarga (2026-12-31):** lo escrito queda en `sessionStorage` de esa pestaña hasta depositar (`keepDraft` en `web/src/dom.ts`). Se borra justo antes de mover el dinero, para que nadie pague dos veces.
- **Asunto con referencia obligatoria (2026-12-31):** la web no deja depositar con un asunto genérico como «Approved»: pide una palabra de cuatro o más letras o números que tenga un número (`hasReference` en `web/src/milestones.ts`). El contrato acepta cualquiera.
- **Un monto que se lee de dos formas no se acepta (2026-12-31):** `1,234` en español y `1.234` en inglés pueden ser mil o uno. La web pide escribirlo de otra forma (`twoReadings` en `web/src/dom.ts`), también en las listas.
- **Fechas de hasta un año (2026-12-31):** la web no acepta un hito más lejano, porque nadie puede cancelar un depósito (`dueProblem` en `web/src/milestones.ts`). El contrato acepta cualquiera.
- **Un correo sobre muchos depósitos (2026-12-31):** el buzón responde por los 20 primeros y pone los demás en la fila (`stillWaiting` en `web/mailbox/desk.ts`). Con más de 20, primero descarta los que solo nombran a esa persona en el enlace.
- **Quién firmó (2026-12-31):** la página de un depósito pagado dice qué servicio de correo firmó la aprobación, si la huella de Stellar coincide con la persona del enlace y con una llave publicada (`whoSigned` en `web/src/match.ts`). El README tiene el enlace completo de un pago aprobado desde un Gmail real: muestra la dirección de quien hizo el proyecto, que lo autorizó ese día. Los demás enlaces con correos reales no se publican.
- **Política de seguridad (2026-12-30):** está en `web/vercel.json` y `vite preview` usa la misma, así que las pruebas la revisan. Una función nueva que cargue algo de otro sitio la tiene que cambiar.
- **Textos de la web:** el inglés es la clave y `web/src/es.ts` tiene el español; una prueba falla si falta alguno.
- **Web:** en `web/`. Arranca con `cd web && npm ci && npm run dev`. `LIVE_TESTNET=1 npm test` recorre todo contra testnet.
- **Publicado (2026-12-30):** `main`, la web y el buzón del VPS tienen la versión actual, con el release `prover-CCFRRAVS`. Un clon limpio de GitHub instala, arranca y baja los archivos de la prueba.
- **Llaves de los servicios de correo:** `web/src/mail.ts` tiene la lista de nombres y se actualiza a mano. Gmail firma con `20260707` desde antes del 2026-12-27; un depósito hecho sin esa llave rechaza sus correos.
- **Recorrido completo con cuentas reales (2026-12-29):** en la web pública, con 5 USDC de prueba: depósito con huella real, enlace enviado solo por Postpaid, billetera elegida desde un Gmail (`de2a301e…`) y pago aprobado desde otro (`bfdbaddb…`), unos 45 segundos por correo. Las dos cuentas son de la misma persona y la misma billetera pagó y recibió. Las páginas se ponen al día solo mientras se miran.
- **Outlook (2026-12-29):** una cuenta de universidad en Microsoft 365 aprobó un pago real en testnet (`d60bfe80…`), en 32 segundos. Para cuentas que no son `@outlook.com` o `@gmail.com`, el botón abre el programa de correo del computador, no la web de Outlook.
- **Varial (2026-12-29):** un depósito de 5 XLM hecho a mano con la extensión en Brave, pagado con un correo (`024a77b5…`). Falta en USDC.
- **Complemento de Gmail (2026-12-29):** `gmail/` (`Code.js` y `appsscript.json`), un panel al lado de los correos: quien paga deposita para quien escribió el correo, quien recibe pide un depósito y quien aprueba recibe el correo ya escrito. Es un prototipo: cada quien instala su copia en Google Apps Script, con los pasos de `#/gmail` y `gmail/README.md`. No está en la tienda de Google. Instalado en un Gmail real el 2026-12-29: un correo enviado desde el panel pagó 5 USDC de prueba (`f53a3465…`) en menos de un minuto. Gmail pide tocar «Usar este correo» antes de leerlo. Falta en la app de Gmail del celular. Las pruebas automáticas usan un Gmail simulado (`web/tests/gmail.spec.ts`). `#/new/for/…` abre el depósito ya empezado y nunca dice quién aprueba. Con cada contrato nuevo hay que cambiar `QUESTION` en `Code.js`; una prueba lo revisa. Desde el 2026-12-30, al abrir un correo de alguien muestra sus pagos y su estado, y entiende las listas; quien paga pega una vez el enlace de su seguimiento. Eso solo se probó con el Gmail simulado, y la copia ya instalada hay que volver a pegarla.
- **Personas simuladas (2026-12-29):** tres agentes, cada uno en su navegador limpio, pagaron, recibieron y aprobaron en la web pública. Por ellos, la página de quien aprueba dice que no paga nada, el correo que nombra la billetera lleva una explicación, y en la demo el botón «Escribir el correo» envía el correo simulado. El README no las menciona. Si algún texto habla de ellas, dice que eran simuladas: nunca se presentan como personas reales.
- **README corto (2026-12-29):** unas 1.200 palabras. El detalle vive en `docs/how-it-works.md`, `docs/development.md` y `docs/limits.md`, en inglés. Si cambia algo de lo que cuentan, se cambia ahí y, si es de los límites principales, también en el README.
- **Video (2026-12-30):** https://youtu.be/nX46cp5quPI, en el canal de quien hizo el proyecto, visible solo con el enlace. Dura 2:31, en inglés y con voz sintética. Las pantallas se grabaron en la web pública. El anterior (`3irkOzoMRVQ`) sigue oculto.
- **Buzón, qué olvida (2026-12-29):** cada hora borra los datos privados de los depósitos que ya no tienen nada por pagar, aunque se hayan reembolsado o pagado sin él.
- **Falta:** que lo use gente ajena y probar otros servicios de correo.
- **Remoto:** `CoKeFish/stellar-hacks-full-orbit` en GitHub, público, con licencia GPL-3.0. Antes de cada push se pregunta.
- **Inscripción en DoraHacks:** hecha el 2026-12-14. La ficha se creó el 2026-12-29: https://dorahacks.io/build/57607. Entregada el 2026-12-30, en revisión. Se puede editar hasta que la califiquen; no hay que volver a entregarla.

Actualiza esta sección cuando cambie algo de lo anterior.

## Fechas (UTC-5, hora de Bogotá)

| Hito | Cuándo |
|---|---|
| Abren las entregas | 2026-12-14 11:00 |
| Cierre original | 2026-12-29 15:00 |
| **Cierre con prórroga** (visto en DoraHacks el 2026-12-29) | 2027-01-01 12:00 |

El reloj oficial es la cuenta regresiva de DoraHacks. No se aceptan entregas tardías.

## Qué exige la entrega

1. **Repo público** con todo el código y un README claro: qué hace, para quién es y cómo se corre.
2. **Algo que corra en Stellar**, en testnet o mainnet, con los contract IDs o unos hashes de transacción para que el jurado lo verifique.
3. **Instrucciones de ejecución**: pasos de instalación, variables de entorno (sin secretos) y el comando único que arranca la demo, en una sección "How to run" del README o en un `AGENTS.md`. Un enlace a una demo en vivo también sirve.

El video de demo es opcional.

## Cómo se califica (100 puntos)

| Criterio | Puntos | La pregunta del jurado |
|---|---|---|
| Producto que funciona | 30 | ¿Compila, corre y hace lo que dice el README? |
| Innovación | 25 | ¿Es nuevo en Stellar o un giro real sobre algo conocido? |
| Encaje de mercado | 25 | ¿Para quién es, y lo usaría de verdad? |
| Calidad del código | 20 | ¿Otro desarrollador confiaría en esto y construiría encima? |

El desempate lo decide el puntaje de "producto que funciona". Premios: 10.000 USD en XLM para los diez primeros (3.000, 2.000, 1.250, 1.000, 750 y cinco de 400).

## Reglas que cambian cómo se trabaja aquí

- **Solo puntúa el trabajo hecho entre la apertura y el cierre.** Se juzga el repo tal como esté a la hora del cierre. No se trae código de proyectos anteriores; si se reutiliza algo propio o de terceros, se declara en el README con su licencia.
- **Lo que el jurado no pueda confirmar cuenta como no hecho.** Si algo está incompleto o simulado, el README lo dice. Un avance honesto vale más que una demo pulida que no se puede verificar.
- **El jurado clona y corre el proyecto.** Antes de entregar, se prueba el "How to run" desde un clon limpio.
- **Nada de secretos ni llaves privadas en el repo.** Las variables van en un `.env.example` sin valores reales.
- **No se manipula la evaluación.** Descalifican el contenido oculto o engañoso pensado para influir en quien evalúa (también en `AGENTS.md` o en el README), la evidencia on-chain falsa o prestada y el uso de varias cuentas.
- **El README y el `AGENTS.md` van en inglés**: son lo que lee el jurado.
- Un proyecto "suave" que funciona le gana a uno ambicioso sin terminar. La originalidad se mide contra lo que ya existe; la lista de lo muy visto está en `docs/hackathon.md`.

## Stack de referencia

Testnet y mainnet corren **Protocol 30 "Bell"**. Versiones a usar:

- Stellar CLI 30.0.1
- Soroban Rust SDK 30.0.0
- JavaScript SDK 17.4.0, con Node 22.12 o superior

Las versiones vigentes se confirman en https://developers.stellar.org/docs/networks/software-versions antes de fijarlas. Para documentación de Stellar, consulta primero la documentación actual (Stellar Docs, Stellar Skills, Raven MCP) en vez de responder de memoria: 2026 trajo seis actualizaciones de protocolo.
