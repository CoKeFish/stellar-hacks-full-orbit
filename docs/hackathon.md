# Stellar Hacks: Full Orbit — referencia

Resumen de las pestañas Details, Ideas, Resources y Rules de la página del hackatón, leídas el 2026-12-14. Si algo aquí contradice a la página, manda la página: https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail

## De qué va

Es el último Stellar Hacks de 2026, planteado como repaso del año. No hay tema ni tecnología obligatorios: se toma algo de lo que Stellar lanzó en 2026 y se construye lo que uno quiera.

Lo que llegó a Stellar este año:

- **Seis actualizaciones de protocolo** (X-Ray, Yardstick, Zipper, Adapter, Protocol 29 y Bell): criptografía apta para ZK, autenticación delegada en cuentas inteligentes, ledgers más rápidos y verificación de firmas poscuánticas.
- **Activos reales**: los fondos y bonos tokenizados pasaron de unos 785 millones a más de 5.000 millones de dólares (SAFO, SWEEP, JQQQ).
- **Nuevas stablecoins**: USDT0, USDe, MGUSD y YLDS, junto a USDC, EURC y PYUSD.
- **Puentes**: Axelar, Circle CCTP y LayerZero.
- **Pagos de agentes**: x402 y MPP en mainnet, y comandos del Stellar CLI pensados para agentes de IA.
- **Privacidad**: librería auditada de Confidential Tokens, vista previa de Stellar Private Payments, verificadores de pruebas Noir y RISC Zero.
- **Oráculos**: RedStone, Pyth y Chainlink se suman a Reflector.
- **DeFi**: Curve, Sushi, AXIS, Zenex y Templar; Blend v2.1.
- **Herramientas**: Smart Account Kit, OpenZeppelin Contracts v0.8, Stellar Registry, Scaffold Stellar, Stellar Skills y el servidor MCP Raven.
- **Wallets**: Freighter pasó a llamarse Varial y MetaMask trae Stellar por defecto.

## Ideas del organizador

Son sugerencias, no requisitos.

### Suave (muy construible)

- **Guardia de precios**: contrato que lee dos o tres oráculos (Reflector, RedStone, Chainlink), toma la mediana y rechaza precios viejos o muy dispares.
- **Depósito desde cualquier cadena**: flujo con Circle CCTP para que alguien llegue con USDC de otra cadena y aterrice en Stellar en un paso.
- **Sin frase semilla y sin comisiones**: registro con passkey, cuenta inteligente y transacciones patrocinadas, metido en una app que la gente ya usa.
- **API de pago en la stablecoin que elijas**: un endpoint detrás de x402 que liquide en EURC o USDT0 en vez de USDC.
- **Nómbralo y pruébalo**: publicar un contrato en Stellar Registry con build reproducible y mostrar una insignia de "código verificado".

### Medio

- **Wallet de agente con límites reales**: cuenta inteligente que deja a un agente pagar por x402 o MPP solo dentro de un presupuesto diario y solo a comercios aprobados.
- **Checkout para el CLI**: plugin del Stellar CLI que paga endpoints x402 y MPP desde la terminal.
- **Poner a trabajar los activos tokenizados**: pedir prestado contra uno, o salir de uno de forma limpia, con Blend, Templar, Curve o AXIS.
- **Panel de pagos de agentes**: indexar los pagos x402 y MPP en Stellar, que los rastreadores públicos aún no cubren.
- **Enrutador de rendimiento**: mover un saldo entre vaults y pools (DeFindex, Blend, Spectra) según tasas en vivo, con etiquetas de riesgo.

### Picante (más piezas)

- **Cuenta resistente a lo cuántico**: cuenta inteligente que verifica firmas ML-DSA (Protocol 30).
- **Wallet de tokens confidenciales**: cliente de la librería Confidential Tokens que genera pruebas en el navegador, lleva saldos y da una llave de vista a un auditor.
- **Una actualización para toda la flota**: fábrica de contratos que actualiza todas las instancias a la vez con los ejecutables compartidos de Protocol 28.
- **Un contrato, un millón de direcciones de depósito**: direcciones de contrato muxed para dar a cada usuario su propia dirección de depósito.

### Salvaje

- **Un mercado que Stellar no tiene**: mercado de predicción, opciones o stablecoin con colateral, con guardias de oráculo.
- **Pago por token**: micropagos en streaming para inferencia de IA sobre canales de pago MPP.
- **Agente de tesorería entre cadenas**: mueve fondos por CCTP, LayerZero y Axelar bajo una política de gasto que fija una persona.

### Ya muy visto este año

Pueden ganar, pero la originalidad se juzga contra lo que ya existe: pools blindados y mixers, paywalls x402, registros y mercados de agentes, puertas de KYC con ZK, demos de prueba de reservas, y clones de Battleship o póker.

## Recursos

Punto de partida: los docs, el CLI y las Stellar Skills para el asistente de IA.

### Protocolo

- Protocol 25 "X-Ray" (enero), BN254 y Poseidon para verificar pruebas ZK: https://stellar.org/blog/developers/stellar-x-ray-protocol-25-upgrade-guide
- Protocol 26 "Yardstick" (mayo), contratos que crean trustlines y cuentas, control de TTL: https://stellar.org/blog/foundation-news/stellar-yardstick-protocol-26-upgrade-guide
- Protocol 27 "Zipper" (julio), autenticación delegada: https://stellar.org/blog/foundation-news/stellar-zipper-protocol-27-upgrade-guide · ejemplo: https://developers.stellar.org/docs/build/smart-contracts/example-contracts/delegate-auth
- Protocol 28 "Adapter" (septiembre), ledgers más rápidos y actualización de flotas de contratos: https://stellar.org/blog/developers/adapter-protocol-28-upgrade-guide
- Protocol 30 "Bell" (noviembre), direcciones de contrato muxed, ML-DSA, timestamps en milisegundos: https://stellar.org/blog/developers/bell-protocol-30-upgrade-guide
- Todas las actualizaciones: https://stellar.org/protocol-upgrades · límites de red: https://lab.stellar.org/network-limits
- Versiones vigentes: https://developers.stellar.org/docs/networks/software-versions

### Cuentas inteligentes y passkeys

- Guía de smart wallets: https://developers.stellar.org/docs/build/guides/contract-accounts/smart-wallets
- Smart Account Kit (cliente TypeScript: passkeys, varios firmantes, políticas de gasto): https://github.com/stellar/smart-account-kit
- OpenZeppelin Relayer (comisiones patrocinadas): https://developers.stellar.org/docs/tools/openzeppelin-relayer
- Tutorial Passkey Guestbook: https://developers.stellar.org/docs/build/apps/guestbook

Aviso: los kits de cuenta inteligente no tienen auditoría pública todavía. Las demos van en testnet o con montos pequeños.

### Pagos de agentes

- x402 en Stellar: https://developers.stellar.org/docs/build/agentic-payments/x402 · facilitador: https://developers.stellar.org/docs/build/agentic-payments/x402/built-on-stellar
- MPP (cobros puntuales y sesiones en streaming): https://developers.stellar.org/docs/build/agentic-payments/mpp
- Stellar CLI para agentes: https://developers.stellar.org/docs/tools/cli/agent-cli
- Pagar APIs con x402 desde el CLI: https://developers.stellar.org/docs/tools/cli/agent-cli/guides/pay-for-apis-x402
- Plugins del CLI: https://developers.stellar.org/docs/tools/cli/plugins-list

### Stablecoins y entre cadenas

- USDT0 (solo mainnet): https://developers.stellar.org/launch/usdt0 · con LayerZero: https://developers.stellar.org/docs/tokens/usdt0-layerzero
- Circle CCTP (funciona en testnet): https://developers.stellar.org/docs/tokens/cross-chain-transfers · contratos: https://developers.circle.com/cctp/references/stellar-contracts
- LayerZero (hay endpoint de testnet): https://docs.layerzero.network/v2/developers/stellar/overview
- Axelar: https://docs.axelar.dev/dev/send-tokens/stellar/intro/
- Emisión de activos: https://developers.stellar.org/docs/tokens/asset-issuance-stack

Aviso: algunos activos tienen lista de permitidos o clawback. Se revisan los flags y el emisor, no solo el código del activo.

### Oráculos

- Proveedores (Reflector, RedStone, Chainlink, Pyth) con direcciones de mainnet y testnet: https://developers.stellar.org/docs/data/oracles/oracle-providers

Aviso: nada que mueva dinero confía en un solo feed. Se revisa la frescura y la liquidez detrás del precio.

### Privacidad y ZK

- ZK en Stellar: https://developers.stellar.org/docs/build/apps/zk · privacidad: https://developers.stellar.org/docs/build/apps/privacy
- Confidential Tokens: https://docs.openzeppelin.com/stellar-contracts/tokens/confidential/confidential
- Stellar Private Payments (vista previa): https://stellar.org/blog/developers/developer-preview-stellar-private-payments
- Verificador RISC Zero: https://stellar.org/blog/developers/risc-zero-verifier
- Verificador Noir / UltraHonk: https://github.com/NethermindEth/rs-soroban-ultrahonk
- Ejemplo Groth16: https://github.com/stellar/soroban-examples/tree/main/groth16_verifier

Aviso: casi todo lo de privacidad es vista previa en testnet. El verificador de Noir prueba que algo se cumple pero aún no oculta las entradas; para entradas ocultas hoy se usa Groth16. Un contrato ZK hecho con Soroban SDK 25.0.0 a 25.2.x se recompila con un SDK actual.

### DeFi

- Blend (préstamos): https://docs.blend.capital/mainnet-deployments
- Soroswap: https://soroswap.finance · DeFindex: https://defindex.io · Aquarius: https://aqua.network
- Curve: https://news.curve.finance/curve-is-live-on-stellar
- AXIS (libro de órdenes): https://axis.markets/docs/developers/overview/
- Zenex (perpetuos): https://zenex-docs.pages.dev/deployments/contract-addresses
- Templar Precept: https://www.templarfi.org/blog/precept
- XOXNO (préstamos y agregador de swaps): https://xoxno.com/docs/stellar-lending/overview
- Estándares de seguridad DeFi: https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices

### Herramientas de desarrollo

- Stellar CLI: https://developers.stellar.org/docs/tools/cli
- Scaffold Stellar (contratos, frontend y clientes tipados en un proyecto): https://developers.stellar.org/docs/tools/scaffold-stellar
- OpenZeppelin Contracts para Stellar: https://developers.stellar.org/docs/tools/openzeppelin-contracts
- Stellar Registry: https://developers.stellar.org/meetings/2026/11/12
- RPC queryEvents (beta): https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/queryEvents · proveedores: https://developers.stellar.org/docs/data/apis/rpc/providers
- Fuzzing y property testing: https://developers.stellar.org/docs/build/guides/testing/fuzzing
- Stellar Docs: https://developers.stellar.org/ · Stellar Lab: https://lab.stellar.org · SDKs: https://developers.stellar.org/docs/tools/sdks

### Asistencia con IA

- Raven MCP (docs y datos del ecosistema): https://raven.stellar.org · endpoint: https://raven.stellar.org/mcp · código: https://github.com/stellar-experimental/stellar-raven
- Construir con IA: https://developers.stellar.org/docs/build/building-with-ai
- Stellar Skills: https://skills.stellar.org/ · repo: https://github.com/stellar/stellar-dev-skill
- llms.txt: https://developers.stellar.org/llms.txt

### Wallets

- Stellar Wallets Kit: https://stellarwalletskit.dev · repo: https://github.com/Creit-Tech/Stellar-Wallets-Kit
- Varial (antes Freighter): https://stellar.org/blog/foundation-news/freighter-is-now-varial
- Seis formas de conectar una wallet: https://developers.stellar.org/meetings/2026/08/20

### Comunidad

- Telegram de Stellar Hacks: https://t.me/+xbR70co9lYU1YmQx
- Discord de Stellar Dev: https://discord.gg/stellardev
- Recursos del ecosistema: https://github.com/stellar/ecosystem-resources/
- FAQ de hackatones Stellar: https://github.com/briwylde08/stellar-hackathon-faq
- Stellar Ecosystem DB (para ver qué existe antes de construir): https://github.com/lumenloop/stellar-ecosystem-db

El equipo nunca escribe primero por DM pidiendo llaves, frases semilla o pagos.

## Reglas oficiales (resumen)

Actualizadas el 2026-12-09. El texto completo está en la pestaña Rules.

- **Quién entra**: mayores de 18, solos o en equipo, fuera de países y listas bajo sanciones de EE. UU., y donde recibir cripto sea legal. No pueden entrar empleados de SDF, el equipo de Stellar Hacks, los jueces ni sus familiares.
- **Cómo se entra**: registro en DoraHacks y envío del proyecto (BUIDL) antes del cierre.
- **Qué se juzga**: solo el trabajo hecho en el periodo de entrega, con el repo como esté al cierre. Debe ser trabajo propio u original, o usar código y servicios de terceros con licencia que lo permita. Sin malware, secretos ni llaves privadas.
- **Un premio por proyecto.** Si menos de diez entregas cumplen los requisitos, los premios sobrantes no se entregan.
- **Pago**: en XLM, al tipo de cambio de mercado del día del envío, a una cuenta Stellar que controle el beneficiario. El premio va completo a un solo beneficiario por proyecto y el equipo lo reparte.
- **Verificación del ganador**: el beneficiario pasa verificación de identidad con Didit (documento oficial con foto, selfie en vivo, listas de sanciones) y entrega formulario fiscal (W-8BEN para no estadounidenses). Hay 14 días desde el aviso; si no se completa, se pierde el premio.
- **Impuestos**: corren por cuenta del ganador.
- **Propiedad**: el proyecto sigue siendo de quien lo hizo, con la licencia que elija. SDF puede mostrarlo y enlazarlo para promoción. Las entregas son públicas.
- **Mainnet**: lo que se despliegue ahí es responsabilidad de quien lo despliega.
