/** Every text of the app and its Spanish translation. Values go in {braces}. */
export const es = {
  // Header, footer and shared words
  'How it works': 'Cómo funciona',
  'Source code': 'Código fuente',
  'Paid examples': 'Ejemplos pagados',
  'Loading…': 'Cargando…',
  'Close': 'Cerrar',
  'Copied': 'Copiado',
  'Private': 'Privado',
  'From': 'De',
  'To': 'Para',
  'Subject': 'Asunto',
  'Paid': 'Pagado',
  'or drop it here': 'o suéltalo aquí',
  'Email file': 'Archivo del correo',
  'How do I get the file?': '¿Cómo consigo el archivo?',
  'open the email on a computer, then ⋮ and': 'abre el correo en un computador, luego ⋮ y',
  'Download message': 'Descargar mensaje',
  'Outlook on the web:': 'Outlook en la web:',
  'open the email, then ⋯,': 'abre el correo, luego ⋯,',
  'Save': 'Guardar',
  'and': 'y',
  'Save as EML': 'Guardar como EML',
  'File': 'Archivo',
  'Save As': 'Guardar como',
  'Raw Message Source': 'Origen del mensaje sin formato',
  'Use the email that was received. Forwarding it breaks the signature.': 'Usa el correo que se recibió. Al reenviarlo se rompe la firma.',

  // Landing
  'Deposit in escrow': 'Depositar en garantía',
  'Your escrows': 'Tus depósitos en garantía',
  'The approver': 'Quien aprueba',
  'Amount': 'Monto',
  'Approver': 'Aprueba',
  'Postpaid · Follow up and pay by email': 'Postpaid · Haz seguimiento y paga por correo',
  'Follow up and pay': 'Haz seguimiento y paga',
  'by email': 'por correo',
  'Get paid': 'Recibir mi pago',
  'Approved: milestone 2': 'Aprobado: hito 2',
  'The payer': 'Quien paga',
  'The receiver': 'Quien recibe',
  '100 USDC to the designer': '100 USDC por el diseño',
  'Approved: order 7733 arrived': 'Aprobado: llegó el pedido 7733',
  '240 USDC to the supplier': '240 USDC al proveedor',
  'Approved: translation of chapter 3': 'Aprobado: traducción del capítulo 3',
  '50 USDC to the translator': '50 USDC por la traducción',
  'Bakery website': 'Web de la panadería',

  // Pages that cannot open
  'Escrow not found': 'Depósito no encontrado',
  'Check that the link is complete, or ask the payer to copy it again.':
    'Revisa que el enlace esté completo, o pide a quien paga que lo copie otra vez.',
  'No answer from Stellar': 'Stellar no responde',
  'Check your connection and reload the page.': 'Revisa tu conexión y recarga la página.',

  // Deposit in escrow
  'Their email': 'Su correo',
  'Write an address': 'Escribir una dirección',
  'Looking for the key of their mail service…': 'Buscando la llave de su servicio de correo…',
  'Checking who that is…': 'Comprobando quién es…',
  'Signature key of {domain} found': 'Firma de {domain} encontrada',
  'They choose their wallet later, from your link.': 'Después elige su billetera, desde tu enlace.',
  'Write the email of who approves.': 'Escribe el correo de quien aprueba.',
  'Write an email address.': 'Escribe una dirección de correo.',
  'Could not find the key that signs the emails of {domain}. Choose an email that you have from this person.':
    'No encontramos la llave que firma los correos de {domain}. Elige un correo que tengas de esta persona.',
  'If {approver} sends “{subject}” by the end of {date}, {amount} go to {receiver}. If not, you can get a refund from {refund}.':
    'Si {approver} envía “{subject}” antes de que termine el {date}, {amount} van a {receiver}. Si no, puedes pedir el reembolso desde el {refund}.',
  'Each email from {approver} releases its milestone to {receiver}, {amount} in all. What nobody collects is refunded to you from a week after its date.':
    'Cada correo de {approver} libera su hito para {receiver}, {amount} en total. Lo que no se apruebe a tiempo se te reembolsa desde una semana después de su fecha.',
  'The first subject has accents or symbols, so the escrow needs exactly that one.':
    'El primer asunto tiene acentos o símbolos, así que hace falta exactamente ese.',
  'Add a reference that only this job has, such as an invoice number. Without it, another email from the same person could release the money.':
    'Añade una referencia que solo tenga este trabajo, como un número de factura. Sin ella, otro correo de la misma persona podría liberar el dinero.',
  'The deposit was not made': 'El depósito no se hizo',
  'Who approves?': '¿Quién aprueba?',
  'Exact subject of the email': 'Asunto exacto del correo',
  'Remove this milestone': 'Quitar este hito',
  'Add a milestone': 'Agregar un hito',
  '{wallet} does not accept {currency} yet. Its owner has to add {currency} to it before it can get paid.':
    '{wallet} todavía no acepta {currency}. Hay que agregarle {currency} para que pueda recibir el dinero.',
  '{wallet} has no account on Testnet. It needs one before it can get paid.':
    '{wallet} no tiene cuenta en Testnet. Necesita una para poder recibir el dinero.',
  '{domain} says that this name is {wallet}.': '{domain} dice que este nombre es {wallet}.',
  'Write an email address, a Stellar address or a name such as ana*lobstr.co.':
    'Escribe un correo, una dirección de Stellar o un nombre como ana*lobstr.co.',
  'Could not find the key that signs the emails of {domain}. Ask this person for a Stellar address.':
    'No encontramos la llave que firma los correos de {domain}. Pide a esta persona una dirección de Stellar.',
  '{domain} does not know this name.': '{domain} no conoce este nombre.',
  '{domain} did not answer. Try again, or ask for a Stellar address.':
    '{domain} no respondió. Vuelve a intentar, o pide una dirección de Stellar.',
  'This name needs a memo, and the contract cannot send one. Ask for a Stellar address of their own.':
    'Este nombre necesita un memo, y el contrato no puede enviarlo. Pide una dirección de Stellar propia.',
  'Deposit {amount}': 'Depositar {amount}',
  'Simulated sender': 'Remitente simulado',
  'Signature of {domain} checked': 'Firma de {domain} comprobada',
  'Signed by {domain}, a different domain. Only continue if you trust it to check who sends.':
    'Firmado por {domain}, otro dominio. Continúa solo si confías en que comprueba quién envía.',
  'Write the subject that releases this amount.': 'Escribe el asunto que libera este monto.',
  'Write the subject without accents or symbols. Mail servers change them on the way.':
    'Escribe el asunto sin acentos ni símbolos. Los servidores de correo los cambian en el camino.',
  'The subject can have up to {max} characters.': 'El asunto puede tener hasta {max} caracteres.',
  'Each milestone needs its own subject.': 'Cada hito necesita su propio asunto.',
  'Choose a future date.': 'Elige una fecha futura.',
  'Choose a date within one year. Until then, nobody can take the money back.':
    'Elige una fecha dentro de un año. Antes de ella, nadie puede recuperar el dinero.',
  'Write an amount above zero, such as 12.5.': 'Escribe un monto mayor que cero, como 12,5.',
  'Write the amount without a sign for the thousands, such as 1000 or 12.5.': 'Escribe el monto sin separar los miles, como 1000 o 12,5.',
  'It could be {big} or {small}. Write it in one of those two ways.': 'Puede ser {big} o {small}. Escríbelo de una de esas dos formas.',
  'Write only the number, such as 1000 or 12.5.': 'Escribe solo el número, como 1000 o 12,5.',
  'Write a smaller amount.': 'Escribe un monto menor.',
  'Write seven decimals or fewer.': 'Escribe siete decimales o menos.',
  '{person} approves their own payment: they can take the money whenever they want.':
    '{person} aprueba su propio pago: puede recibir el dinero cuando quiera.',
  'Opening the wallet…': 'Abriendo la billetera…',
  'Depositing…': 'Depositando…',
  'Confirm in Varial…': 'Confirma en Varial…',
  'The wallet does not have enough {currency}. Lower the amount and try again.':
    'La billetera no tiene suficientes {currency}. Baja el monto y vuelve a intentar.',
  'Get test money': 'Conseguir dinero de prueba',
  'Getting test money…': 'Consiguiendo dinero de prueba…',
  'The test money arrived.': 'Llegó el dinero de prueba.',
  'There was no test {currency} for an amount so large. Write 1000 or less.': 'No hay tanto {currency} de prueba. Escribe 1000 o menos.',
  '{wallet} is not a wallet: nobody could take the money out of it. Write another address.':
    '{wallet} no es una billetera: nadie podría sacar el dinero de ahí. Escribe otra dirección.',
  'There was no test {currency} to get now. Try again, or use another currency.':
    'Ahora no hay {currency} de prueba. Vuelve a intentar o usa otra moneda.',
  'Stellar Testnet did not accept it. No money moved. Try again.': 'Stellar Testnet no lo aceptó. No se movió dinero. Vuelve a intentar.',
  'Varial did not share an address. Unlock it and try again.': 'Varial no compartió una dirección. Desbloquéala y vuelve a intentar.',
  'Varial did not sign. Check that it is set to Testnet and try again.': 'Varial no firmó. Revisa que esté en Testnet y vuelve a intentar.',

  // An escrow
  'Escrow': 'Depósito en garantía',
  'Milestone': 'Hito',
  'Milestone {number}': 'Hito {number}',
  'Receiver': 'Recibe',
  'This escrow has ended.': 'Este depósito terminó.',
  '{amount} in escrow': '{amount} en garantía',
  '{amount} refunded': '{amount} reembolsados',
  'Refunded': 'Reembolsado',
  'In escrow': 'En garantía',
  'Refunded {date}': 'Reembolsado el {date}',
  'This is an example. Its people are simulated and only live in the browser that made it: open the link there.':
    'Es un ejemplo. Sus personas son simuladas y solo existen en el navegador que lo creó: abre el enlace ahí.',
  'The key of {domain} is not the one of the receiver in this escrow. Before you start, check that the wallet is yours.':
    'La llave de {domain} no es la de quien recibe en este depósito. Antes de empezar, comprueba que la billetera sea tuya.',
  '{domain} does not publish the key in this escrow. It may be impossible to collect.':
    '{domain} no publica la llave de este depósito. Puede ser imposible recibir el dinero.',
  'Use another wallet': 'Usar otra billetera',
  'It is now in {wallet}. Stellar only saw the proof, not the email.': 'Ya están en {wallet}. Stellar solo vio la prueba, no el correo.',
  'Not done yet': 'Todavía no',
  'This milestone was already paid or refunded.': 'Este hito ya se pagó o se reembolsó.',
  'This email was sent before the deposit. It needs a newer one.': 'Este correo se envió antes del depósito. Hace falta uno más nuevo.',
  'This email already released another milestone from the same payer. Each email works once.':
    'Este correo ya liberó otro hito de quien paga. Cada correo sirve una vez.',
  'This email is from {actual}. The escrow needs one from {expected}.': 'Este correo es de {actual}. Hace falta uno de {expected}.',
  'Its subject is “{actual}”. The escrow waits for {subjects}.': 'Su asunto es “{actual}”. El depósito espera {subjects}.',
  'Its mail service signed it with a different key than the ones in this escrow. Ask the payer for a new one.':
    'Su servicio de correo lo firmó con una llave distinta a las de este depósito. Pide uno nuevo a quien paga.',
  'Refund {amount} to the payer': 'Reembolsar {amount} a quien pagó',
  'Refunding…': 'Reembolsando…',
  'Not refunded yet': 'Sin reembolsar todavía',
  'Money refunded': 'Dinero reembolsado',
  'This app does not know this token. It may be worthless:': 'Esta app no conoce este token. Puede no valer nada:',
  'check the token': 'revisa el token',
  'before you count on it.': 'antes de contar con él.',
  '{amount} units of an unknown token': '{amount} unidades de un token desconocido',
  'Payer': 'Paga',
  'Not chosen yet': 'Sin elegir',
  'The receiver has not chosen a wallet yet.': 'Quien recibe todavía no ha elegido una billetera.',
  'Copy link': 'Copiar enlace',
  'Everything was paid.': 'Todo se pagó.',
  '{amount} paid': '{amount} pagados',
  'Paid {date}': 'Pagado el {date}',
  'An unknown sender': 'Un remitente desconocido',
  'Signed by {domain}, a different domain': 'Firmado por {domain}, otro dominio',
  'Approved with an email that {domain} signed': 'Aprobado con un correo que firmó {domain}',
  'Signature key of {domain} checked': 'Firma de {domain} comprobada',
  'Could not check the key of {domain}': 'No se pudo comprobar la llave de {domain}',
  'Choose the email (.eml)': 'Elige el correo (.eml)',
  'Checking the email…': 'Comprobando el correo…',
  'Check the email': 'Comprobar el correo',
  'Download': 'Descarga',
  'Prove it without revealing it': 'Probarlo sin revelarlo',
  '{amount} sent': '{amount} enviados',
  'View transaction': 'Ver transacción',
  'View contract on Stellar': 'Ver contrato en Stellar',
  'Wait until the other proof finishes.': 'Espera a que termine la otra prueba.',
  'This email was sent after its last day.': 'Este correo se envió después de su último día.',
  'Stellar Testnet did not answer. Nothing was spent: try again.': 'Stellar Testnet no respondió. No se gastó nada: vuelve a intentar.',
  'Stellar Testnet did not answer. Try again.': 'Stellar Testnet no respondió. Vuelve a intentar.',
  '{amount} went back to {payer}.': '{amount} volvieron a {payer}.',
  'The proving files are not on this server. See "Prover files" in docs/development.md.':
    'Los archivos de la prueba no están en este servidor. Mira "Prover files" en docs/development.md.',
  'The download was interrupted. Check your connection and try again: it continues where it stopped.':
    'La descarga se interrumpió. Revisa tu conexión y vuelve a intentar: sigue donde quedó.',
  'This device could not make the proof. Try on a computer with more free memory.':
    'Este equipo no pudo crear la prueba. Intenta en un computador con más memoria libre.',

  // The receiver chooses a wallet
  'Choosing your wallet': 'Eligiendo tu billetera',
  'Save your wallet on Stellar': 'Guardar tu billetera en Stellar',
  'The payer already wrote the wallet of this escrow, and nobody can change it.':
    'Quien paga ya escribió la billetera de este depósito, y nadie puede cambiarla.',
  'A more recent email already chose the wallet.': 'Un correo más reciente ya eligió la billetera.',
  'The date of this email is in the future. Check the clock of the computer that sent it.':
    'La fecha de este correo está en el futuro. Revisa el reloj del equipo que lo envió.',
  'Open': 'Abrir',

  // Get paid
  'Choose your wallet': 'Elige tu billetera',
  'Link of the escrow': 'Enlace del depósito',
  'This is not the whole link of an escrow. Ask the payer to copy it again.':
    'Este no es el enlace completo de un depósito. Pide a quien paga que lo copie otra vez.',

  // Paid examples
  'Verify payment': 'Verificar el pago',
  'The proof is valid, but the testnet record does not match this payment.':
    'La prueba es válida, pero el registro de testnet no corresponde a este pago.',
  'Payment confirmed on Stellar Testnet': 'Pago confirmado en Stellar Testnet',
  'The receiver got {amount} test XLM in transaction {transaction}.':
    'Quien recibe obtuvo {amount} XLM de prueba en la transacción {transaction}.',
  'Check the proof and the transaction of milestones that were already released on testnet. The emails are synthetic.':
    'Comprueba la prueba y la transacción de hitos que ya se liberaron en testnet. Los correos son sintéticos.',
  'Paid example': 'Ejemplo pagado',
  'Paid on Stellar Testnet': 'Pagados en Stellar Testnet',
  'View original email': 'Ver el correo original',
  'Try again': 'Intentar otra vez',
  'Checking proof…': 'Comprobando la prueba…',
  'Checking Stellar…': 'Comprobando en Stellar…',
  'Proof did not match': 'La prueba no coincide',
  'This copy of the example was altered.': 'Esta copia del ejemplo fue alterada.',
  'Could not check the proof': 'No se pudo comprobar la prueba',
  'Check your connection and try again.': 'Revisa tu conexión y vuelve a intentar.',
  'Proof verified locally': 'Prueba verificada en este equipo',
  'Looking up the original claim on Stellar Testnet.': 'Buscando el pago original en Stellar Testnet.',
  'Transaction mismatch': 'La transacción no coincide',
  'Stellar Testnet is unavailable. Try again to confirm the transaction.':
    'Stellar Testnet no está disponible. Vuelve a intentar para confirmar la transacción.',
  'Original email': 'Correo original',
  'Sample only. The recipient and body are visible here on your device.':
    'Solo es una muestra. El destinatario y el mensaje se ven aquí, en tu equipo.',
  'Signed headers': 'Encabezados firmados',
  'Download .eml': 'Descargar .eml',

  // Emails that cannot be used. They come from circuits/lib/email.ts and mail.ts.
  'Could not look up the sender. Check your connection and try again.':
    'No se pudo consultar el remitente. Revisa tu conexión y vuelve a intentar.',
  'This file has no email headers. Download the original message as an .eml file.':
    'Este archivo no tiene encabezados de correo. Descarga el mensaje original como archivo .eml.',
  'The sender address in this email has a format we cannot read.':
    'La dirección del remitente de este correo tiene un formato que no podemos leer.',
  'This email is not signed. Forwarded, sent or copied messages lose the signature: download the one that was received.':
    'Este correo no está firmado. Los mensajes reenviados, enviados o copiados pierden la firma: descarga el que se recibió.',
  'This email uses a kind of signature that is not supported yet.': 'Este correo usa un tipo de firma que todavía no se admite.',
  'This email names its signer in a way that is not valid. Do not trust it.':
    'Este correo nombra a quien lo firma de una forma que no es válida. No confíes en él.',
  '{domain} no longer publishes the key that signed this email. Try a more recent one.':
    '{domain} ya no publica la llave que firmó este correo. Prueba con uno más reciente.',
  'The signature of {domain} does not match. The email was changed after it was sent.':
    'La firma de {domain} no coincide. El correo se cambió después de enviarse.',
  '{domain} signs with a key size that is not supported yet.': '{domain} firma con un tamaño de llave que todavía no se admite.',
  '{domain} does not sign the subject of its emails, so it cannot be proved.':
    '{domain} no firma el asunto de sus correos, así que no se puede probar.',
  'The signed headers of this email are too long to prove.': 'Los encabezados firmados de este correo son demasiado largos para probarlos.',
  'The subject must have between 1 and {max} characters.': 'El asunto debe tener entre 1 y {max} caracteres.',
  '{domain} does not sign a date that we can read, so it cannot be proved when this email was sent.':
    '{domain} no firma una fecha que podamos leer, así que no se puede probar cuándo se envió este correo.',

  // Prewritten emails and the approver's page
  'Postpaid will send each person their link by email.': 'Postpaid le enviará a cada persona su enlace por correo.',
  'Write the email': 'Escribir el correo',
  'Can you approve “{name}”?': '¿Puedes aprobar “{name}”?',
  'When it is done, approve the payment of “{name}” here. It is only one email:':
    'Cuando esté listo, aprueba aquí el pago de “{name}”. Es un solo correo:',
  '{amount} in escrow for you': '{amount} en garantía para ti',
  'The payment of “{name}” is already in escrow. Open this link to see it and get paid:':
    'El pago de “{name}” ya está en garantía. Abre este enlace para verlo y recibirlo:',
  'Is it late? Remind them': '¿Se tarda? Recuérdaselo',
  'To approve': 'Por aprobar',
  'Approve': 'Aprobar',
  'I approve “{name}”.': 'Apruebo “{name}”.',
  'There is nothing left to approve.': 'No queda nada por aprobar.',
  'Your approvals arrived. Each payment leaves when its turn comes and the receiver has a wallet.':
    'Tus aprobaciones llegaron. Cada pago sale cuando le llega su turno y quien recibe tiene billetera.',
  'The day to approve it has passed': 'Ya pasó el día para aprobarlo',
  'Approved: {reference}': 'Aprobado: {reference}',

  'The page of each person': 'La página de cada persona',

  // The wallet that a fingerprint or a face opens
  'My wallet': 'Mi billetera',
  'Do you not see the window for your fingerprint?': '¿No ves la ventana para poner tu huella?',
  'Show it again': 'Mostrarla otra vez',
  'Sign in': 'Entrar',
  'Sign out': 'Cerrar sesión',
  'Use your fingerprint or face': 'Usa tu huella o tu rostro',
  'There is no password and nothing to install.': 'No hay contraseña ni nada que instalar.',
  'It is optional. Your wallet, your escrows and your people, on all your devices.':
    'Es opcional. Tu billetera, tus depósitos y tus personas, en todos tus dispositivos.',
  'Your escrows are saved, encrypted. On another device, sign in with the same passkey.':
    'Tus depósitos están guardados y cifrados. En otro dispositivo, entra con la misma llave de acceso.',
  'Your escrows are only in this browser.': 'Tus depósitos solo están en este navegador.',
  'Your escrows could not be saved now, so you are still signed in. Try again.':
    'No se pudieron guardar tus depósitos, así que tu sesión sigue abierta. Inténtalo otra vez.',
  'Create my wallet': 'Crear mi billetera',
  'I already have one': 'Ya tengo una',
  'Available': 'Disponible',
  'Address': 'Dirección',
  'Copy address': 'Copiar dirección',
  'Also': 'También',
  'Currency': 'Moneda',
  'Send money': 'Enviar dinero',
  'Stellar address': 'Dirección de Stellar',
  'Send': 'Enviar',
  'Write a Stellar address. It starts with G or C.': 'Escribe una dirección de Stellar. Empieza por G o por C.',
  'It is now in {wallet}.': 'Ya está en {wallet}.',
  'Nothing was sent': 'No se envió nada',
  'The payment was canceled or Stellar did not answer. Try again.': 'El pago se canceló o Stellar no respondió. Vuelve a intentar.',
  'It was not confirmed. No money moved. Try again.': 'No se confirmó. No se movió dinero. Vuelve a intentar.',
  'Confirm with your fingerprint or face…': 'Confirma con tu huella o tu rostro…',
  'Creating your wallet. Follow your device and wait a few seconds…':
    'Creando tu billetera. Sigue a tu dispositivo y espera unos segundos…',
  'Follow your device…': 'Sigue a tu dispositivo…',
  'The wallet was not created. Try again, or choose another option.': 'La billetera no se creó. Vuelve a intentar o elige otra opción.',
  'The wallet was not created. On a phone, turn on a passkey service, such as iCloud Keychain or Google Password Manager, and try again.':
    'La billetera no se creó. En un celular, activa un servicio de llaves de acceso, como el Llavero de iCloud o el Administrador de contraseñas de Google, y vuelve a intentar.',
  'No wallet was opened. Try again, or create one.': 'No se abrió ninguna billetera. Vuelve a intentar o crea una.',

  // The demo bar and testnet
  'Demo': 'Demo',
  'Simulated people and test money': 'Personas simuladas y dinero de prueba',
  'You see it as': 'Lo ves como',
  'Payer and approver': 'Quien paga y aprueba',
  'Download it': 'Descargarlo',
  'Leave': 'Salir',
  'Simulate the email of {name}': 'Simular el correo de {name}',
  'Simulate the approval of {name}': 'Simular la aprobación de {name}',
  'See it as the receiver': 'Verlo como quien recibe',
  'See it as the approver': 'Verlo como quien aprueba',
  'You pay. The example is already filled in: follow the steps.': 'Tú pagas. El ejemplo ya está escrito: sigue los pasos.',
  'The demo pays with test money.': 'La demo paga con dinero de prueba.',
  'The demo sends no real email. Now get the money as the receiver.':
    'La demo no envía correos reales. Ahora recibe el dinero como quien recibe.',
  'A made-up email that already released money on testnet.': 'Un correo inventado que ya liberó dinero en testnet.',
  'Testnet': 'Testnet',
  'Menu': 'Menú',
  'This money is not real': 'Este dinero no es real',
  'Postpaid runs on Stellar Testnet. Its money has no value, and the contract has not been audited.':
    'Postpaid funciona en Stellar Testnet. Su dinero no tiene valor y el contrato no está auditado.',

  // Home and help
  'One person or many. The money waits in escrow, and an email releases it. Whoever approves needs no wallet and no account.':
    'A una persona o a muchas. El dinero espera en garantía y un correo lo libera. Quien aprueba no necesita billetera ni cuenta.',
  'Everyone on one page': 'Todos en una página',
  'Paste a list and sign once. Then you see who has to act, until when and what was paid.':
    'Pega una lista y firma una vez. Después ves a quién le toca actuar, hasta cuándo y qué se pagó.',
  'See an example': 'Ver un ejemplo',
  'Photos of the shop, 30 USDC': 'Fotos del local, 30 USDC',
  'Menu translation, 45 USDC': 'Traducción del menú, 45 USDC',
  'Logo design, 60 USDC': 'Diseño del logo, 60 USDC',
  'Has to choose a wallet': 'Tiene que elegir su billetera',
  'Waits for Dana’s approval': 'Falta que Dana apruebe',
  'With a fingerprint': 'Con huella',
  'It opens the wallet, and there is nothing to install.': 'Abre la billetera y no hay que instalar nada.',
  'Try the demo': 'Probar la demo',
  'Did you get a link?': '¿Te enviaron un enlace?',
  'Open it': 'Ábrelo',
  'Approved with a normal email': 'Se aprueba con un correo normal',
  'Does the email of your approver work?': '¿Sirve el correo de quien aprueba?',
  'Check it': 'Comprobar',
  'Only what comes after the @ is looked up.': 'Solo se consulta lo que va después de la @.',
  'The address of someone at {domain} is not enough. To deposit, you also need an email that this person sent you.':
    'La dirección de alguien de {domain} no basta. Para depositar también necesitas un correo que esa persona te haya enviado.',
  '{domain} does not publish any mail server. Check how it is written.':
    '{domain} no publica ningún servidor de correo. Revisa cómo está escrito.',
  '{domain} has an old key of 1024 bits, which does not work. Use another address of this person.':
    '{domain} tiene una llave antigua de 1024 bits, que no sirve. Usa otra dirección de esa persona.',
  'Postpaid does not answer now. The emails that you already sent are not lost: mail services try again on their own.':
    'Postpaid no responde en este momento. Los correos que ya enviaste no se pierden: los servicios de correo lo vuelven a intentar solos.',
  'This address is enough: {domain} publishes a key that Postpaid can check.':
    'Esta dirección basta: {domain} publica una llave que Postpaid puede comprobar.',
  'These are examples. The payer chooses who and what.': 'Son ejemplos. Quien paga elige quién y qué.',
  'By milestones': 'Por hitos',
  'One deposit. Each part is released with its own email.': 'Un solo depósito. Cada parte se libera con su propio correo.',
  'Private emails': 'Correos privados',
  'No address and no message ends up on the blockchain.': 'Ninguna dirección ni ningún mensaje queda en la blockchain.',
  'With a refund': 'Con reembolso',
  'If nobody approves in time, the payer can ask for a refund.': 'Si nadie aprueba a tiempo, quien paga puede pedir el reembolso.',
  'deposits, and each person gets their link by email.': 'deposita, y cada persona recibe su enlace por correo.',
  'opens theirs, chooses a wallet and says when the job is done.': 'abre el suyo, elige una billetera y dice cuándo terminó el trabajo.',
  'sends an email that is already written. It can be the payer.':
    'envía un correo que ya está escrito. Puede ser la misma persona que paga.',
  'Dates and refunds': 'Fechas y reembolsos',
  'Only an email sent after the deposit and before its last day counts. The receiver has one more week to use it. Then the payer can ask for a refund.':
    'Solo vale un correo enviado después del depósito y antes de su último día. Quien recibe tiene una semana más para usarlo. Después, quien paga puede pedir el reembolso.',
  'What everyone can see': 'Qué puede ver todo el mundo',
  'The amounts, the dates and the wallets are public on Stellar. The emails and the subjects are not: they travel in the links, so share them only with these people.':
    'Los montos, las fechas y las billeteras son públicos en Stellar. Los correos y los asuntos no: viajan en los enlaces, así que compártelos solo con estas personas.',

  // The animated example of the home
  'Example of a payment': 'Ejemplo de un pago',
  'Pause': 'Pausar',
  'Play': 'Reproducir',
  'Deposit': 'Depositar',
  'Receive': 'Recibir',
  'The payer fills in three things': 'Quien paga llena tres datos',
  'Deposit 100 USDC': 'Depositar 100 USDC',
  'One tap sends the link': 'Envía el enlace con un toque',
  '100 USDC in escrow for you': '100 USDC en garantía para ti',
  'Sent': 'Enviado',
  'Ana sets up her wallet': 'Ana crea su billetera',
  'Wallet created with a fingerprint': 'Billetera creada con la huella',
  'Confirmed with an email': 'Confirmada con un correo',
  'Dana approves by email': 'Dana aprueba por correo',
  'The payer approves by email': 'Quien paga aprueba por correo',
  'Approved: website': 'Aprobado: sitio web',
  'That email brings the money, and it is all in writing': 'Con ese correo llega el dinero, y todo queda por escrito',
  'To ana@studio.example': 'Para ana@studio.example',
  'Send my money to this wallet': 'Envía mi dinero a esta billetera',
  'From ana@studio.example': 'De ana@studio.example',
  'From dana@studio.example': 'De dana@studio.example',
  '100 USDC in Ana’s wallet': '100 USDC en la billetera de Ana',

  // The mailbox of Postpaid
  'Waiting for your email. It can take a minute.': 'Esperando tu correo. Puede tardar un minuto.',
  'Use a file instead': 'Usar un archivo',
  'Did the approval reach you?': '¿Te llegó la aprobación?',
  'Send that email to another mailbox of yours. Download it there and drop it here.':
    'Envía ese correo a otro buzón tuyo. Descárgalo allá y suéltalo aquí.',
  'Copy the subject': 'Copiar el asunto',
  'The money arrives when': 'El dinero llega cuando',
  'approves by email.': 'apruebe por correo.',
  'If you got that email, download it and drop it here.': 'Si te llegó ese correo, descárgalo y suéltalo aquí.',
  'The money': 'El dinero',
  'reaches the receiver by itself.': 'le llega solo a quien recibe.',
  'The mailbox of Postpaid reads the emails that you send to it. It keeps only their headers, and only until it uses them. The one in which you choose your wallet stays, so the next payment from the same person arrives alone. An email that delivers a job stays whole, with its files and encrypted: only whoever has the link can read it.':
    'El buzón de Postpaid lee los correos que le envías. Solo guarda sus encabezados, y solo hasta usarlos. El correo en el que eliges tu billetera se queda, para que el próximo pago de la misma persona llegue solo. Lo que entrega quien recibe también se queda, cifrado: solo lo puede leer quien tenga el enlace.',
  'If you sign in, it also keeps your escrows, encrypted. Only your fingerprint or face opens them.':
    'Si inicias sesión, también guarda tus depósitos, cifrados. Solo se abren con tu huella o tu rostro.',
  'Approved and paid': 'Aprobado y pagado',
  'The receiver already has {amount}.': 'Quien recibe ya tiene {amount}.',
  'The money leaves as soon as the wallet of the receiver is ready.': 'El dinero sale en cuanto la billetera de quien recibe esté lista.',
  'Your email arrived': 'Llegó tu correo',
  'Paying now. It usually takes less than a minute.': 'Pagando. Suele tardar menos de un minuto.',
  'In line. Emails before this one: {count}. About {minutes} min.': 'En fila. Correos antes de este: {count}. Unos {minutes} min.',
  'That is all. The money leaves when your email arrives, and you can close this page.':
    'Eso es todo. El dinero sale cuando llegue tu correo, y puedes cerrar esta página.',
  'You can close this page: Postpaid finishes alone.': 'Puedes cerrar esta página: Postpaid termina solo.',
  'Now only the approval is missing.': 'Ahora solo falta la aprobación.',
  'Its subject has to be exactly the one that the page wrote.': 'Su asunto tiene que ser exactamente el que escribió la página.',
  'The contract did not accept this email.': 'El contrato no aceptó este correo.',
  'Postpaid does not answer now. Nothing was spent: try again in a few minutes.':
    'Postpaid no responde ahora. No se gastó nada: inténtalo en unos minutos.',
  'Postpaid could not finish. Send the email again.': 'Postpaid no pudo terminar. Envía el correo otra vez.',
  'Too many emails are waiting. Try again in a few minutes.': 'Hay demasiados correos en espera. Inténtalo en unos minutos.',

  // The form of the payer
  'You pay and approve. The money waits until you send an email.': 'Tú pagas y apruebas. El dinero espera hasta que envíes un correo.',
  'Your email releases “{subject}”.': 'Tu correo libera “{subject}”.',
  'See every milestone': 'Ver todos los hitos',
  'You pay. This link already filled in some answers: check them before you continue.':
    'Tú pagas. Este enlace ya llenó algunas respuestas: revísalas antes de seguir.',
  'You pay. The money waits until the approver sends an email.': 'Tú pagas. El dinero espera hasta que quien aprueba envíe un correo.',
  'People': 'Personas',
  'Who receives the money?': '¿Quién recibe el dinero?',
  'Their email or Stellar address': 'Su correo o su dirección de Stellar',
  'Me': 'Yo',
  'Someone else': 'Otra persona',
  'Your email': 'Tu correo',
  'Choose an email of theirs (.eml)': 'Elige un correo suyo (.eml)',
  'Write who receives the money.': 'Escribe quién recibe el dinero.',
  'Writing the email…': 'Escribiendo el correo…',
  'Checking…': 'Comprobando…',
  'Continue': 'Continuar',
  'How much?': '¿Cuánto?',
  'Change who receives': 'Cambiar quién recibe',
  'Change who approves': 'Cambiar quién aprueba',
  'Amount in {currency}': 'Monto en {currency}',
  'Name of the job (optional)': 'Nombre del trabajo (opcional)',
  'Payment of {amount}': 'Pago de {amount}',
  'Approve by': 'Aprobar hasta',
  'Total': 'Total',
  'Split it into milestones': 'Dividirlo en hitos',
  'Choose the subject of the email': 'Elegir el asunto del correo',
  'The email that releases the money needs this exact subject. Change it if you wait for one that already has its own, such as a notice of delivery.':
    'El correo que libera el dinero debe tener este asunto exacto. Cámbialo si esperas uno que ya tiene el suyo, como un aviso de entrega.',
  'Once you deposit, nobody can change it.': 'Después de depositar, nadie puede cambiarlo.',
  'The agreement': 'El acuerdo',
  'I already have a wallet': 'Ya tengo una billetera',
  'Pay with Varial': 'Pagar con Varial',
  'You pay with your fingerprint or face. Nothing to install.': 'Pagas con tu huella o tu rostro. No se instala nada.',
  'From your wallet {wallet}.': 'Desde tu billetera {wallet}.',
  'From your wallet {wallet}, which has {amount}.': 'Desde tu billetera {wallet}, que tiene {amount}.',
  'This browser cannot use fingerprints or faces.': 'Este navegador no puede usar la huella ni el rostro.',
  'Varial is not installed in this browser. Install it, or create a wallet here.':
    'Varial no está instalada en este navegador. Instálala o crea una billetera aquí.',

  // Several people: the form and the follow-up
  'Pay several people': 'Pagar a varias personas',
  'You sign once, and each person has a deposit of their own.': 'Firmas una sola vez, y cada persona tiene su propio depósito.',
  'One per line: name, email, amount, job': 'Una por línea: nombre, correo, monto, trabajo',
  'You can paste it from a spreadsheet. The job is optional.': 'Puedes pegarla de una hoja de cálculo. El trabajo es opcional.',
  'Checking the list…': 'Comprobando la lista…',
  'People: {count}. In all: {amount}.': 'Personas: {count}. En total: {amount}.',
  'Write at least two people, one on each line.': 'Escribe al menos dos personas, una en cada línea.',
  'One deposit pays up to {max} people, and this list has {count}. Make another one for the rest.':
    'Un depósito paga hasta a {max} personas, y esta lista tiene {count}. Haz otro para las demás.',
  'Line {line}: the email address is missing.': 'Línea {line}: falta el correo.',
  'Line {line}: “{email}” is not a whole email address.': 'Línea {line}: “{email}” no es un correo completo.',
  'Line {line}: {email} is already on line {other}.': 'Línea {line}: {email} ya está en la línea {other}.',
  'Line {line}: the amount is missing, after the email address.': 'Línea {line}: falta el monto, después del correo.',
  'Line {line}: “{amount}” could be {big} or {small}. Write it in one of those two ways.':
    'Línea {line}: “{amount}” puede ser {big} o {small}. Escríbelo de una de esas dos formas.',
  'Line {line}: “{amount}” is not an amount. Write it like 1250.5, without other signs.':
    'Línea {line}: “{amount}” no es un monto. Escríbelo como 1250,5, sin otros signos.',
  'Line {line}: the mail service of {domain} does not publish the key that signs its emails, so it cannot be used here.':
    'Línea {line}: el servicio de correo de {domain} no publica la llave que firma sus correos, así que aquí no se puede usar.',
  'And {count} more.': 'Y {count} más.',
  'A name for all of it (optional)': 'Un nombre para el conjunto (opcional)',
  'Until when?': '¿Hasta cuándo?',
  '{amount} for {count} people. {approver} approves each one with an email, until the end of {date}. What is not approved can be refunded to you from {refund}.':
    '{amount} para {count} personas. {approver} aprueba a cada una con un correo, hasta que termine el {date}. Lo que no se apruebe se te puede reembolsar desde el {refund}.',
  '{amount} for {count} people. {approver} approves each milestone of each person with an email, and each one pays an equal part. What is not approved can be refunded to you from a week after its date.':
    '{amount} para {count} personas. {approver} aprueba con un correo cada hito de cada persona, y cada uno paga una parte igual. Lo que no se apruebe se te puede reembolsar desde una semana después de su fecha.',
  'Payments to {count} people': 'Pagos a {count} personas',
  'Bakery opening': 'Apertura de la panadería',
  'Logo design': 'Diseño del logo',
  'Menu translation': 'Traducción del menú',
  'Photos of the shop': 'Fotos del local',
  'Window lettering': 'Letrero de la vitrina',
  'You pay. What needs attention comes first.': 'Tú pagas. Lo que necesita atención va primero.',
  'You pay and approve. What needs attention comes first.': 'Tú pagas y apruebas. Lo que necesita atención va primero.',
  'You approve these payments. Each one needs an email of yours.': 'Tú apruebas estos pagos. Cada uno necesita un correo tuyo.',
  'Every payment has ended.': 'Todos los pagos terminaron.',
  'Show': 'Mostrar',
  'Everyone': 'Todas',
  'Due soon': 'Vencen pronto',
  'No wallet yet': 'Sin billetera',
  'To refund': 'Por reembolsar',
  'History': 'Historial',
  'Send {person} their link.': 'Envía su enlace a {person}.',
  '{person} has to choose a wallet.': '{person} tiene que elegir su billetera.',
  'Already approved. {person} has to choose a wallet.': 'Ya está aprobado. {person} tiene que elegir su billetera.',
  'Postpaid is saving their wallet.': 'Postpaid está guardando su billetera.',
  'Already approved. Postpaid is saving their wallet, and then it pays.':
    'Ya está aprobado. Postpaid está guardando su billetera y después paga.',
  '{person} has to approve it.': '{person} tiene que aprobarlo.',
  'You approve it when the job is done.': 'Lo apruebas tú, cuando el trabajo esté hecho.',
  'Nobody approved it in time. The money can go back to the payer.': 'Nadie lo aprobó a tiempo. El dinero puede volver a quien paga.',
  'Until {date}': 'Hasta el {date}',
  'It can be refunded from {date}': 'Se puede reembolsar desde el {date}',
  'Refund {amount}': 'Reembolsar {amount}',
  'Remind them': 'Recordárselo',
  'Write to {person}': 'Escribirle a {person}',
  'You wrote to them with their link': 'Le escribiste con su enlace',
  'Postpaid sent them their link': 'Postpaid le envió su enlace',
  'Postpaid reminded them': 'Postpaid se lo recordó',
  'They chose the wallet {wallet}': 'Eligió la billetera {wallet}',
  'Each person gets their link, and the approver only one for everyone.':
    'Cada persona recibe su enlace, y quien aprueba uno solo para todas.',
  'Send one email for each person': 'Envía un correo por cada persona',
  'Reminder sent': 'Recordatorio enviado',
  'It is in the same thread as the first email, and the answers do not go to Postpaid. If they do not see it, it may be in Spam.':
    'Va en el mismo hilo del primer correo, y las respuestas no le llegan a Postpaid. Si no lo ven, puede estar en Spam.',
  'Postpaid could not write to them now': 'Postpaid no pudo escribirle ahora',
  'Try again to send it from your own email.': 'Inténtalo otra vez para enviarlo desde tu propio correo.',
  'There are {count} payments in escrow. Approve each one when its job is done, with one email for each person:':
    'Hay {count} pagos en garantía. Aprueba cada uno cuando el trabajo esté hecho, con un correo por persona:',
  '{amount} for “{name}” still wait for you. Choose the wallet where you want them:':
    '{amount} por “{name}” te siguen esperando. Elige la billetera donde los quieres:',
  '“{name}” still waits for your approval. If the job is done, approve it here:':
    '“{name}” sigue esperando tu aprobación. Si el trabajo está hecho, apruébalo aquí:',
  'See them and approve': 'Verlos y aprobar',

  // The page of the payer
  'Deposit made': 'Depósito hecho',
  'See what each person sees': 'Mira lo que ve cada persona',
  'Send them their links': 'Envíales sus enlaces',
  'Send them their link': 'Envíale su enlace',
  'They have their links': 'Ya tienen sus enlaces',
  'They have their link': 'Ya tiene su enlace',
  'Postpaid is sending them…': 'Postpaid los está enviando…',
  'Postpaid wrote to {people}. If they do not see it, it may be in Spam.':
    'Postpaid ya envió el enlace a {people}. Si no lo ven, puede estar en Spam.',
  'It is only one email, and it is already written.': 'Es un solo correo y ya está escrito.',
  'Each person has a page of their own.': 'Cada persona tiene su propia página.',
  'Copy the link of the receiver': 'Copiar el enlace de quien recibe',
  'Copy the link of the approver': 'Copiar el enlace de quien aprueba',
  '{amount} in escrow: “{name}”': '{amount} en garantía: “{name}”',
  'The payment of “{name}” is already in escrow.': 'El pago de “{name}” ya está en garantía.',
  'To get the money:': 'Para recibir el dinero:',
  'To approve it, when it is done:': 'Para aprobarlo, cuando esté hecho:',
  'See it and approve': 'Verlo y aprobar',
  'of an unknown token': 'de un token desconocido',
  'Someone wrote your address in Postpaid, which holds payments until an email approves them. If you do not expect this, ignore it. It runs on Stellar Testnet: its money has no value.':
    'Alguien escribió tu dirección en Postpaid, que guarda pagos hasta que un correo los aprueba. Si no esperas esto, ignóralo. Funciona en testnet de Stellar: su dinero no tiene valor.',
  'Send it again': 'Enviarlo otra vez',
  'Send the approver their link': 'Envía su enlace a quien aprueba',
  'With it, approving is one email that is already written.': 'Con él, aprobar es enviar un correo que ya está escrito.',
  'Approve when the job is done': 'Aprueba cuando el trabajo esté hecho',
  'One email of yours releases the money.': 'Un correo tuyo libera el dinero.',
  'Wait until it is paid': 'Espera a que se pague',
  'There is nothing else to do.': 'No tienes que hacer nada más.',
  'Due': 'Plazo',
  'Milestones': 'Hitos',
  'Wallet': 'Billetera',
  'Approve by {date}': 'Aprobar hasta el {date}',
  'Use the email before {date}': 'Usa el correo antes del {date}',
  'Nobody used the email by {date}': 'Nadie usó el correo hasta el {date}',
  'The time to use the email has passed.': 'El plazo para usar el correo ya pasó.',
  'The time to use the email has passed. What is left can be refunded to the payer.':
    'El plazo para usar el correo ya pasó. Lo que queda se le puede reembolsar a quien paga.',
  'The receiver still has time to get it.': 'Quien recibe todavía tiene tiempo para recibirlo.',

  // The page of the receiver
  'Open your link': 'Abre tu enlace',
  'The payer sent it to you.': 'Te lo envió quien paga.',
  'You receive this money. Follow the steps to get it.': 'Tú recibes este dinero. Sigue los pasos para tenerlo.',
  'This is what everyone can see on Stellar. To get the money, ask the payer for the whole link.':
    'Esto es lo que todo el mundo puede ver en Stellar. Para recibir el dinero, pide el enlace completo a quien paga.',
  'It opens with your fingerprint or face. Nothing to install.': 'Se abre con tu huella o tu rostro. No se instala nada.',
  'I already have one here': 'Ya tengo una aquí',
  'Use a Stellar address': 'Usar una dirección de Stellar',
  'Your Stellar address': 'Tu dirección de Stellar',
  'Change': 'Cambiar',
  'Confirm it with an email': 'Confírmala con un correo',
  'Its subject is in English and names your wallet. Do not change it.': 'El asunto va en inglés y nombra tu billetera. No lo cambies.',
  'With this email I choose the wallet where I get my money. It does not send money to anyone.':
    'Con este correo elijo la billetera donde recibo mi dinero. No le envía dinero a nadie.',
  'So nobody else can choose for you. It opens already written: send it from':
    'Así nadie más puede elegir por ti. Se abre ya escrito: envíalo desde',
  'Get the money': 'Recibe el dinero',
  'Wallet confirmed': 'Billetera confirmada',
  'Get the proving files, 244 MB the first time': 'Descargar los archivos de la prueba, 244 MB la primera vez',
  'Keep this page open. The email does not leave this computer.': 'No cierres esta página. El correo no sale de este computador.',

  // The escrows of Trustless Work
  'Inside Gmail': 'Dentro de Gmail',
  'Deposit, ask for a deposit and approve next to your emails.': 'Deposita, pide un depósito y aprueba al lado de tus correos.',
  'With Trustless Work': 'Con Trustless Work',
  'Its escrows can also be approved by email.': 'Sus depósitos también se pueden aprobar por correo.',
  'See how': 'Ver cómo',
  'Approve in Trustless Work': 'Aprobar en Trustless Work',
  'Trustless Work holds the money. With Postpaid, whoever approves only sends an email.':
    'Trustless Work guarda el dinero. Con Postpaid, quien aprueba solo envía un correo.',
  'Admin': 'Administra',
  'Without a deposit': 'Sin dinero todavía',
  'Name Postpaid in your escrow': 'Pon a Postpaid en tu depósito',
  'When you create it in Trustless Work, use this address as': 'Al crearlo en Trustless Work, usa esta dirección como',
  'Address of your escrow': 'Dirección de tu depósito',
  'Try it with an example': 'Probar con un ejemplo',
  'Write the address of the escrow. It starts with C.': 'Escribe la dirección del depósito. Empieza por C.',
  'This is not an escrow of Trustless Work that Postpaid can approve. It has to be a multi-release one, version 2, on testnet.':
    'Este no es un depósito de Trustless Work que Postpaid pueda aprobar. Tiene que ser de varios hitos (multi-release), versión 2, en testnet.',
  'This escrow does not name Postpaid. Create it with the address above as its approver and its release signer.':
    'Este depósito no nombra a Postpaid. Créalo con la dirección de arriba como approver y release signer.',
  'Say who approves': 'Di quién aprueba',
  'Only its admin can, and only once:': 'Solo puede quien lo administra, y una sola vez:',
  'Email of who approves': 'Correo de quien aprueba',
  'Confirm with my wallet': 'Confirmar con mi billetera',
  'Confirm with Varial': 'Confirmar con Varial',
  'That wallet is not the admin of this escrow. Use {wallet}.': 'Esa billetera no administra este depósito. Usa {wallet}.',
  'Only the browser that chose who approves has that link.': 'Ese enlace solo lo tiene el navegador donde se eligió quién aprueba.',
  'In dispute': 'En disputa',
  'Several wallets': 'Varias billeteras',
  'Trustless Work has the money and keeps {percent}% of each payment.':
    'Trustless Work tiene el dinero y se queda con el {percent} % de cada pago.',
  'Trustless Work has the money. It keeps {percent}% of each payment, and its platform {platform}%.':
    'Trustless Work tiene el dinero. Se queda con el {percent} % de cada pago, y su plataforma con el {platform} %.',
  'This milestone is in dispute in Trustless Work.': 'Este hito está en disputa en Trustless Work.',
  'The escrow does not have the money of this milestone yet. Try again after the deposit.':
    'El depósito todavía no tiene el dinero de este hito. Vuelve a intentar cuando lo tenga.',
  'Creating the escrow in Trustless Work…': 'Creando el depósito en Trustless Work…',
  'Saying who approves…': 'Diciendo quién aprueba…',
  'Design': 'Diseño',
  'Website online': 'Web publicada',

  // The add-on for Gmail
  'Postpaid inside Gmail': 'Postpaid dentro de Gmail',
  'A panel next to your emails, for whoever pays, receives or approves.':
    'Un panel al lado de tus correos, para quien paga, quien recibe y quien aprueba.',
  'What each person gets': 'Qué ve cada persona',
  'The payer opens an email from Ana': 'Quien paga abre un correo de Ana',
  'Deposit now. She gets the money when the approval email is sent.':
    'Deposita ahora. Ella recibe el dinero cuando se envíe el correo que aprueba.',
  'Deposit for this person': 'Depositar para esta persona',
  'Ana writes to a client': 'Ana le escribe a un cliente',
  'Ask for a deposit': 'Pedir un depósito',
  'Bakery website, 100 USDC': 'Web de la panadería, 100 USDC',
  'Put it in the email': 'Ponerlo en el correo',
  'The approver opens the email with the link': 'Quien aprueba abre el correo con el enlace',
  '100 USDC, waiting for the email': '100 USDC, espera el correo',
  'The payer follows up': 'Quien paga hace seguimiento',
  '100 USDC, delivered, to approve': '100 USDC, entregado, falta aprobar',
  'Approve 100 USDC': 'Aprobar 100 USDC',
  'The approval is still a normal email that the person sends. Gmail signs it, and the contract checks that signature.':
    'La aprobación sigue siendo un correo normal que la persona envía. Gmail lo firma, y el contrato comprueba esa firma.',
  'Try it in your Gmail': 'Pruébalo en tu Gmail',
  'It is a prototype and it is not in the Google store yet, so you install a copy of your own. On a computer it takes a few minutes.':
    'Es un prototipo y todavía no está en la tienda de Google, así que instalas tu propia copia. En un computador toma unos minutos.',
  'Create an empty project in Google Apps Script.': 'Crea un proyecto vacío en Google Apps Script.',
  'Open Apps Script': 'Abrir Apps Script',
  'In its settings, turn on “Show appsscript.json manifest file in editor”.':
    'En su configuración, activa «Mostrar el archivo de manifiesto appsscript.json en el editor».',
  'In the editor, paste each file over the one with the same name.':
    'En el editor, pega cada archivo encima del que tiene el mismo nombre. Code.gs puede llamarse «Código.gs».',
  'Copy Code.gs': 'Copiar Code.gs',
  'Copy appsscript.json': 'Copiar appsscript.json',
  'Save. Then choose Deploy, Test deployments and Install.': 'Guarda. Después elige Implementar, Implementaciones de prueba e Instalar.',
  'Reload Gmail, open an email and choose Postpaid on the right. Google asks for your permission the first time.':
    'Recarga Gmail, abre un correo y elige Postpaid a la derecha. Google te pide permiso la primera vez.',
  'To try an approval, make a deposit where someone else approves and write your own Gmail address there. The email with your link arrives in seconds.':
    'Para probar una aprobación, haz un depósito donde apruebe otra persona y escribe ahí tu propio Gmail. El correo con tu enlace llega en segundos.',
  'What it can read': 'Qué puede leer',
  'Only the email that you have open, never the rest of your inbox. Nothing leaves Gmail unless that email has a link of Postpaid. It never sends an email or moves money: you press Send.':
    'Solo el correo que tienes abierto, nunca el resto de tu bandeja. Nada sale de Gmail, salvo que ese correo tenga un enlace de Postpaid. Nunca envía un correo ni mueve dinero: tú pulsas Enviar.',
  'See its code': 'Ver su código',

  // The page of the approver
  'Do you approve this payment?': '¿Apruebas este pago?',
  'Amount in USDC (dollars)': 'Monto en USDC (dólares)',
  'USDC are digital US dollars.': 'USDC son dólares digitales.',
  'The money is already in escrow. You pay nothing.': 'El dinero ya está en garantía. Tú no pagas nada.',
  'You approve “{name}”. One email of yours releases the money.': 'Tú apruebas «{name}». Un correo tuyo libera el dinero.',
  'Nothing left to approve': 'Nada por aprobar',
  'Send one email': 'Envía un correo',
  'It opens already written. Send it from': 'Se abre ya escrito. Envíalo desde',
  'without changing the subject.': 'sin cambiar el asunto.',
  'Approve {amount}': 'Aprobar {amount}',
  'Did you send it?': '¿Ya lo enviaste?',
  'Open it again': 'Abrirlo otra vez',
  'Approved': 'Aprobado',
  'Only your fingerprint or face opens it.': 'Solo se abre con tu huella o tu rostro.',

  // What the receiver delivers
  'When you finish, send a normal email: say what you did and attach your files.':
    'Cuando termines, envía un correo normal: cuenta qué hiciste y adjunta tus archivos.',
  'Is something missing? Send another email.': '¿Falta algo? Envía otro correo.',
  'You can also answer the last email of Postpaid.': 'También puedes responder el último correo de Postpaid.',
  'to': 'a',
  'In the demo, this window takes the place of your mail app.': 'En la demo, esta ventana hace de tu programa de correo.',
  'Message': 'Mensaje',
  'Attach a file': 'Adjuntar un archivo',
  'Cancel': 'Cancelar',
  'Files that you attach': 'Archivos que adjuntas',
  'Remove': 'Quitar',
  'In the demo, the files can take 3 MB.': 'En la demo, los archivos pueden pesar 3 MB.',
  'Hi! The website is online, with the menu and the map.': '¡Hola! La web ya está publicada, con el menú y el mapa.',
  'milestone {number}': 'hito {number}',
  'Delivered': 'Entregado',
  '{person} can already see it, and has to approve it.': '{person} ya puede verlo y tiene que aprobarlo.',
  'Delivered {date}': 'Entregado el {date}',
  'Milestone {number}, delivered {date}': 'Hito {number}, entregado el {date}',
  'Signed by {person}': 'Lo firmó {person}',
  'Sent by {person}': 'Lo envió {person}',
  'This is not what {person} signed. Do not trust it.': 'Esto no es lo que firmó {person}. No confíes en ello.',
  'Postpaid does not answer now. Try again in a few minutes.': 'Postpaid no responde ahora. Vuelve a intentar en unos minutos.',
  'Its receiver did not sign this. Do not trust it.': 'Esto no lo firmó quien recibe. No confíes en ello.',
  'See its fingerprint on Stellar': 'Ver su huella en Stellar',
  'Stellar has another fingerprint. Do not trust it.': 'Stellar tiene otra huella. No confíes en ello.',
  'Delivered: {what}': 'Entregado: {what}',
  'Delivered. {person} has to approve it.': 'Entregado. {person} tiene que aprobarlo.',
  'Delivered. Approve it if it is right.': 'Entregado. Apruébalo si está bien.',
  'You approve “{name}”. Look at what was delivered: one email of yours releases the money.':
    'Tú apruebas «{name}». Mira lo que se entregó: un correo tuyo libera el dinero.',
  'Postpaid wrote again to the approver': 'Postpaid volvió a escribirle a quien aprueba',
  'Postpaid sent the approver their link': 'Postpaid le envió su enlace a quien aprueba',
  'Try again later, or write to them from your own email.': 'Vuelve a intentar más tarde, o escríbele desde tu correo.',
  '{person} says that “{name}” is done. See what they delivered and, if it is right, approve it:':
    '{person} dice que «{name}» está listo. Mira lo que entregó y, si está bien, apruébalo:',
  'See what they delivered': 'Ver lo que entregó',
  'Your wallet is ready': 'Tu billetera está lista',
  'When “{name}” is done, answer this email: say what you did and attach your files. {person} will see it to approve the payment.':
    'Cuando termines «{name}», responde este correo: cuenta qué hiciste y adjunta tus archivos. {person} lo verá para aprobar el pago.',
  'Your delivery arrived': 'Tu entrega llegó',
  '{person} can already see what you sent for “{name}”. If something is missing, answer this email.':
    '{person} ya puede ver lo que enviaste de «{name}». Si falta algo, responde este correo.',
  'See the payment': 'Ver el pago',
  'The signature of this email does not cover its text. Send it again, without a program that changes it on the way.':
    'La firma de este correo no cubre su texto. Envíalo otra vez, sin un programa que lo cambie en el camino.',
  'This email is empty. Write what you did, or attach your files.': 'Este correo está vacío. Escribe qué hiciste o adjunta tus archivos.',
  'There is no more room for the files of this job. Send a link to them instead.':
    'Ya no hay espacio para los archivos de este trabajo. Envía un enlace a ellos.',
  'Write this email to {mailbox}. Someone else sent it here.': 'Escribe este correo a {mailbox}. Alguien más lo envió aquí.',
  'You have several payments, and this email does not say which one it is about. Answer the email that Postpaid sent you about it.':
    'Tienes varios pagos y este correo no dice de cuál es. Responde el correo que Postpaid te envió sobre ese pago.',

  // The news for whoever pays
  'Get the news by email': 'Recibir avisos por correo',
  'When someone delivers, when a payment is made and when a date is close. You ask for it with an email that is already written.':
    'Cuando alguien entregue, cuando se haga un pago y cuando una fecha esté cerca. Los pides con un correo ya escrito.',
  'The news of this follow-up already go out by email.': 'Los avisos de este seguimiento ya salen por correo.',
  'News': 'Avisos',
  'With this email I ask Postpaid to write to me about “{name}”.': 'Con este correo le pido a Postpaid que me escriba sobre «{name}».',
  'Too many people get these news.': 'Demasiadas personas reciben estos avisos.',
  'Another domain signed this email, and not the one of its address. These news only take emails that their own mail service signs.':
    'Este correo lo firmó otro dominio, y no el de su dirección. Para estos avisos solo vale un correo que firme su propio servicio.',
  'News of “{name}”': 'Avisos de «{name}»',
  'You get an email here when someone delivers, when a payment is made and when a date is close.':
    'Recibes un correo aquí cuando alguien entregue, cuando se haga un pago y cuando una fecha esté cerca.',
  'This is new:': 'Esto es lo nuevo:',
  '{person} delivered “{job}”. It waits for the approval.': '{person} entregó «{job}». Falta que lo aprueben.',
  '{amount} paid to {person} for “{job}”.': '{amount} pagados a {person} por «{job}».',
  'The last day to approve “{job}”, of {person}, is {date}.': 'El último día para aprobar «{job}», de {person}, es el {date}.',
  'Nobody approved “{job}”, of {person}, in time. You can ask for {amount} back.':
    'Nadie aprobó a tiempo «{job}», de {person}. Puedes pedir que te devuelvan {amount}.',
  'the receiver': 'quien recibe',
  'See the follow-up': 'Ver el seguimiento',
  'You asked for these emails. Postpaid runs on Stellar Testnet: its money has no value.':
    'Tú pediste estos correos. Postpaid funciona en Stellar Testnet: su dinero no tiene valor.',
  'Stop these emails': 'No recibir más estos correos',
} as const
export type Text = keyof typeof es
