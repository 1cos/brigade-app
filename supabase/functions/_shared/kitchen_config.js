// Regole della Cucina fuori dal codice di calcolo (B-192 passo 1, 30/11/2026). SOLO DATI: nessuna logica.
// Si cambia qui un margine o un nome fornitore; i motori (checklist_core, knowledge_core) leggono questo file.
// Le soglie sono quelle di prima, identiche: la prova di parità è tests/parita_passo1.mjs.

/* Margins per item and weekday (R1.11 study on POS 9/6 → 15/10/2026, 13–15 samples per weekday; ~/brigade-audit-work/b51/r111).
   lobster: thawed the same morning in ~15 min, more can be thawed during service → prudent. Friday a bit more: the
   leftovers can serve Saturday. Saturday prudent (+5%). shrimp: for today (Chef 16/10, fish prepared in the morning).
   arrabbiata: cannot be made in the middle of service → more cover. gnocco: the 2 kg batch decides, the margin barely matters.
   calamari / salmon / branzino whole: R1.11b study (~/brigade-audit-work/b51/r111/fish_eval.mjs). */
export const MARGINS = Object.freeze({
  lobster:    { weekday: 0.10, 5: 0.25, 6: 0.05 },
  shrimp:     { weekday: 0.15, 5: 0.25, 6: 0.15 },
  gnocco:     { weekday: 0.25, 5: 0.25, 6: 0.25 },
  arrabbiata: { weekday: 0.25, 5: 0.30, 6: 0.20 },
  calamari:   { weekday: 0.15, 5: 0.15, 6: 0.10 },
  salmon:     { weekday: 0, 5: 0.25, 6: 0 },               // small numbers (2–4 a day): rounding up to whole filets already covers
  branzino_filet: { weekday: 0.25, 5: 0.30, 6: 0.30 },     // R1.11.3: Siciliana × 1 filet (Chef). Backtest 9/6→15/10 (~/brigade-audit-work/b51/r112/filet_margin.mjs):
                                                            // short Mon–Thu 10/58, Fri 3/14, Sat 1/13; a filet thaws in ~10 min, so a short day is fixed in service
  branzino_whole: { weekday: 0, 5: 0, 6: 0 },              // 0–3 a day: rounding up to a whole fish already covers
})
export const DEFAULT_MARGIN = 0.15

/* Nome del fornitore mostrato allo Chef; quello tecnico resta in Brigade (fatture, alias e prezzi si agganciano al tecnico). */
export const VENDOR_DISPLAY = { "Hardie's Fresh Foods / Dairyland Produce": "Chef's Warehouse" }

/* Interruttore del passo 2 (be_ready): sola lettura, affiancata, NON alimenta la checklist. Spento = l'operazione risponde 'off'. Ritorno: false. */
export const BE_READY = Object.freeze({ enabled: true, samples: 8,
  // margine stretto = P90 degli 8, APPROVATO da Max il 30/11/2026. Criterio: TEMPO DI SCONGELAMENTO (non la deperibilita):
  // lobster, shrimp, branzino scongelano subito -> P90; calamari e salmone scongelano lentamente -> MASSIMO pieno (la copertura viene prima).
  // Resta un calcolo AFFIANCATO finche non c'e il GO di installazione.
  tight: Object.freeze({ keys: ['lobster', 'shrimp', 'branzino_filet', 'branzino_whole'], rule: 'p90', approved: true }) })

/* Passo 3 (B-192, su COPIA): quali stazioni prendono il numero da be_ready invece che dal calcolo di prima. enabled:false = checklist come oggi
   (provato identico). Ritorno: enabled false (o stations vuoto). Una stazione alla volta, solo con GO di installazione. */
export const FEED_FROM_BE_READY = Object.freeze({ enabled: true, stations: Object.freeze(['pasta', 'oven', 'tableside']) })

/* Passo 4 (B-192, GO Max 01/12/2026): pulizia. true = il server usa il modulo condiviso (pos_names.js per i nomi POS e le scritte vietate; facts.ts per ingredientFacts).
   false = il codice di prima (copie originali conservate). Output IDENTICO nei due casi (tests/parita_passo45). Ritorno: false, oppure rimettere la funzione di prima. */
export const SHARED = Object.freeze({ pos_names: true, facts: true })

/* Passo 5 (B-192, GO Max 01/12/2026): operazione aggregata cucina_oggi (sola lettura, solo Chef finche non c'e un nuovo GO). enabled:false = risponde 'off'. */
export const CUCINA_OGGI = Object.freeze({ enabled: true })
