# Phase 6 — Streaming & Generative UI

Implementation handoff untuk Codex — AI Cat Health Agent

## 0. Instruksi untuk Codex

Implementasikan Phase 6 pada repository yang sedang terbuka. Dokumen ini mengikuti diskusi Phase 6 dan menyertakan koreksi integrasi yang perlu diperiksa. Bukan bukti bahwa kode Phase 1–5 sudah terpasang atau lulus pengujian.

1. Inspect `AGENTS.md`, working tree, `package.json`, lockfile, `tsconfig.json`, route/module/runtime aktual, serta tipe dan source SDK Anvia. Baca `docs/PHASE_4_APPLICATION_MODULES.md` dan `docs/PHASE_5_MEDICAL_GUARDRAILS.md` jika tersedia.
2. Reuse seluruh business logic Phase 1–5, terutama ownership, emergency preflight, guardrails, evidence ledger, working memory, interaction claim, result persistence, chat lock, dan screening lifecycle. Jangan membuat agent runtime kedua yang dapat melewati guardrails.
3. Verifikasi semua signature native Anvia (`agent.stream`, event types, result, cancellation, continuation/response), Hono streaming, dan Bun server pada versi terpasang. Contoh code mengikuti percakapan, belum diuji. Adaptasi minimal terhadap API aktual, jangan mengarang method atau menyembunyikan mismatch dengan `any`.
4. Implementasikan backend streaming dan kontrak Generative UI saja. Jangan memilih framework frontend secara final, membuat frontend lengkap, menambah tabel stream/message, atau mengerjakan Phase 7–8 tanpa instruksi baru.
5. Production restriction Phase 4–5 tetap wajib. Gunakan kasus fiktif. Jangan mengeluarkan raw model text/reasoning/arguments/results, private memory, atau continuation. Medical response harus melewati native enforced policy dan backend checks sebelum public event.
6. Jalankan typecheck dan pemeriksaan lokal yang tersedia. Jangan melakukan DB reset, migration destruktif, ingestion berbayar, atau panggilan LLM nyata tanpa izin yang sesuai. Laporkan checks aktual, API mismatch, dan blocker. Jika Phase 5 belum tersedia, laporkan dependency tersebut, jangan menggantinya dengan mock seolah guardrails aktif.

## 1. Keputusan arsitektur yang harus dipertahankan

- Bun, Hono.js, TypeScript strict, Zod 4, Prisma 7, PostgreSQL. Module Driven Architecture (`route`, `service`, `schema`). Prefix `/api/v1`.
- Single Controlled Agent, Anvia native agent loop, DeepSeek Flash melalui gateway configurable. Native First, Custom When Necessary.
- RAG Qdrant `cat_diseases` target 50 dokumen, OpenAI `text-embedding-3-small` 1536 dimensi, dense cosine similarity; topK 10 broad / 5 refined. Tidak ada semantic caching, hybrid search, reranking, vector memory, MCP, atau multi-agent.
- Enam tools: `get_cat_profile`, `search_diseases` (native), `get_disease_details`, `update_screening_context`, `assess_screening_context`, `ask_questions` (native). Jangan tambah tool atau planner agent untuk streaming.
- Anvia Prisma Memory dengan scope `{sessionId:chat.id,userId}`; Working Memory di `Screening.workingMemory`; `AgentInteraction` menyimpan form, continuation, answers, status, expiry; final snapshot di `Screening.result`.
- Medical guardrails Phase 5: emergency preflight sebelum pending interaction check, native policy enforce, provenance check, fresh evidence per run, citation and readiness validation, canonical references, result finalization. Guardrails teknis belum validasi klinis penuh; `validatedForClinicalUse: false` dan development-only.
- Tool concurrency 1, max turns 8, clarification rounds 3, timeout 90s, form TTL 24 jam sebagai baseline; gunakan config aktual.
- Transport MVP: Hono SSE, POST + JSON + Bearer token, custom public event envelope yang tipis. Native Anvia stream tetap mengelola agent loop.
- Tidak ada automatic stream replay pada MVP. Recovery dari PostgreSQL/memory melalui REST endpoints. Frontend lengkap ditunda Phase 8.

## 2. Goal dan safety invariants

Goal: tampilkan progress agent secara real-time, lalu tampilkan hasil atau dynamic form setelah seluruh checks dan persistence yang diperlukan selesai.

```text
Frontend POST message / form answers
  -> Hono auth + schema + ownership + development restriction
  -> Hono SSE
  -> shared Agent Runtime (emergency preflight, lock, claim, lifecycle)
  -> native agent.stream({ prompt, session } OR { continuation, response })
  -> allowlisted progress events (no clinical content)
  -> await stream.result (terminal outcome)
  -> native guardrails + backend validation + persistence
  -> safe result / public interaction / safe error
  -> run_end -> close
```

Real-time progress bukan raw chain of thought. Jangan forward text_delta, reasoning_delta, tool_call_delta, generation payload, provider metadata, raw tool arguments/results, continuation, hidden prompts atau raw error. Native enforced guardrails dapat buffer text, tetapi backend tetap **tidak meneruskan** raw text delta: validasi backend masih harus dijalankan setelah terminal outcome. UI memakai data yang sudah divalidasi, tidak menjalankan HTML/React buatan LLM.

Emergency guidance harus tetap diberikan tanpa menunggu LLM/Qdrant/profil/pending form; Phase 5 rule limitations tetap berlaku. Jangan membuat client disconnect, persistence failure, atau status generik mengubah arahan emergency menjadi misleading reassurance.

## 3. Files dan dependency

```text
src/ai/
  streaming/
    stream.types.ts
    stream.events.ts
    stream.service.ts
  runtime/
    agent.service.ts                 # update shared runtime
    interaction.service.ts           # reuse/adjust recovery if needed
    screening-result.service.ts      # reuse Phase 5
  agents/cat-health.agent.ts          # reuse {agent,evidence}
src/modules/chat/
  chat.schema.ts                      # reuse
  chat.service.ts                     # options pass-through
  chat.route.ts                       # add 2 SSE routes
src/shared/utils/
  sse.ts
```

No new backend dependency untuk baseline. `hono/streaming` menyediakan `streamSSE`. Optional future frontend example memakai `eventsource-parser` (install di frontend nanti, bukan backend). `@anvia/server`, `@anvia/client`, `@anvia/react`, `@anvia/react-ui` adalah opsi evaluasi berikutnya, bukan dependency wajib fase ini.

Reuse `AppEnv`, `authMiddleware`, `validate`, `success`, `AppError`, `env`, `aiConfig`, `prisma`, `agentResponseSchema`, `AgentResponse`, `createCatHealthAgent(context,currentUserInput)` return `{agent,evidence}`, `agentService`, `interactionService`, `screeningResultService`, `withChatLock`, `withScreeningRun`.

## 4. Public streaming protocol

`src/ai/streaming/stream.types.ts`

```ts
import type { AgentResponse } from '@/ai/schemas/response.schema';

export type PublicQuestion = {
  id: string;
  text: string;
  choices?: { label: string; value: string }[];
  allowCustom?: boolean;
};
export type StreamStatus =
  | 'COMPLETED' | 'WAITING_FOR_USER' | 'EMERGENCY'
  | 'BLOCKED' | 'CANCELLED' | 'FAILED';
export type ChatStreamEvent =
  | { type: 'run_start' }
  | { type: 'status'; message: string }
  | { type: 'tool_start' | 'tool_end'; tool: string; message: string }
  | { type: 'guardrail'; message: string }
  | { type: 'interaction'; interactionId: string; questions: PublicQuestion[]; expiresAt: string }
  | { type: 'result'; data: AgentResponse & { references?: unknown[] } }
  | { type: 'error'; code: string; message: string }
  | { type: 'run_end'; status: StreamStatus };
export type StreamEmitter = (event: ChatStreamEvent) => Promise<void>;
export type RunOptions = { signal?: AbortSignal; emit?: StreamEmitter };
```

Ini kontrak aplikasi, bukan event native Anvia. Implementasi sebaiknya menggunakan discriminated union + Zod runtime validation untuk public event boundary (jika feasible di repo); tipe di atas merupakan baseline diskusi. References sebaiknya typed dengan `diseaseId`, `diseaseName`, `knowledgeVersion`, `sources: {name,url}[]` daripada `unknown[]`. Jangan menambah arbitrary payload. Metadata technical/clinical validation dan persistence failure perlu dipertahankan secara eksplisit bila relevan untuk UI; jangan menganggap persistence sukses jika field tersebut false.

| Event | Kapan | Payload yang boleh tampil |
| --- | --- | --- |
| `run_start` | HTTP stream mulai | type saja |
| `status` | tahap runtime/validasi | fixed safe message |
| `tool_start` | native tool call | allowlisted tool name + fixed message |
| `tool_end` | native tool result | allowlisted tool name + neutral/success-aware message |
| `guardrail` | native guardrail decision | fixed safe status, bukan raw reason |
| `interaction` | setelah form tervalidasi dan persisted | interactionId, projected questions, expiresAt |
| `result` | setelah backend validation/persistence | public AgentResponse, canonical references |
| `error` | blocked/failed | stable safe code + message |
| `run_end` | terminal | StreamStatus |

Semantik terminal: `run_end` COMPLETED berarti eksekusi HTTP berhasil selesai, bukan `Screening.status=COMPLETED`, bukan clinical clearance. WAITING_FOR_USER berarti durable pending form sudah tersedia dan koneksi ditutup. Jangan stream dua terminal outcomes. Connection abort mungkin tidak bisa mengirim run_end; client wajib reload state. Cancellation tidak rollback side effects.

## 5. Tool progress mapping

`src/ai/streaming/stream.events.ts`

```ts
const toolMessages: Record<string, {start: string; end: string}> = {
  get_cat_profile: { start: 'Memeriksa profil kucing...', end: 'Pemeriksaan profil selesai.' },
  search_diseases: { start: 'Mencari referensi kesehatan...', end: 'Pencarian referensi selesai.' },
  get_disease_details: { start: 'Memeriksa detail penyakit...', end: 'Pemeriksaan detail selesai.' },
  update_screening_context: { start: 'Memperbarui informasi gejala...', end: 'Pemrosesan informasi selesai.' },
  assess_screening_context: { start: 'Menilai informasi yang tersedia...', end: 'Penilaian konteks selesai.' },
  ask_questions: { start: 'Menyiapkan pertanyaan tambahan...', end: 'Pertanyaan selesai diproses.' },
};
export const getToolMessage = (toolName: string, phase: 'start'|'end') =>
  Object.hasOwn(toolMessages, toolName) ? toolMessages[toolName][phase] : undefined;
```

Only known tool names. Jangan interpolasi raw input/result ke message. Jika event native membedakan success/failure, gunakan pesan yang sesuai (jangan menyatakan retrieval sukses jika tool error). `tool_call` berarti model meminta tool, bukan bukti tool benar-benar berhasil dieksekusi. Tool call ID internal boleh dipakai untuk korelasi UI jika dibutuhkan dan telah diproyeksikan dengan aman; baseline tidak memerlukannya.

## 6. Native Anvia streaming consumer

`src/ai/streaming/stream.service.ts`

Contoh API dari diskusi; verifikasi field event, `stream.events`, `stream.result`, `stream.cancel` dengan installed types. Gunakan satu consumer iterator per stream.

```ts
import type { createCatHealthAgent } from '@/ai/agents/cat-health.agent';
import type { StreamEmitter } from './stream.types';
import { getToolMessage } from './stream.events';

type CatHealthAgent = Awaited<ReturnType<typeof createCatHealthAgent>>['agent'];
type CatHealthStream = ReturnType<CatHealthAgent['stream']>;

export const consumeAgentStream = async (stream: CatHealthStream, emit?: StreamEmitter) => {
  try {
    for await (const event of stream.events) {
      switch (event.type) {
        case 'tool_call': {
          const tool = event.toolCall.toolName;
          const message = getToolMessage(tool, 'start');
          if (message) await emit?.({type:'tool_start', tool, message});
          break;
        }
        case 'tool_result': {
          const tool = event.toolName;
          const message = getToolMessage(tool, 'end');
          if (message) await emit?.({type:'tool_end', tool, message});
          break;
        }
        case 'guardrail_decision':
          await emit?.({type:'guardrail', message:'Pemeriksaan keamanan sedang diproses.'});
          break;
        default: break; // Never forward native event object.
      }
    }
    return await stream.result;
  } catch (error) {
    stream.cancel('Stream consumer stopped');
    throw error;
  }
};
```

Pastikan cleanup/cancellation sesuai kontrak SDK, termasuk promise result yang mungkin reject agar tidak terjadi unhandled rejection. Jangan memanggil `generate()` setelah stream untuk mendapatkan hasil kedua. `stream.result` adalah terminal outcome yang akan diproses oleh existing `handleOutcome(context,outcome,evidence)`. Jangan menggunakan event text sebagai final result.

## 7. Integrasi ke shared Agent Runtime

`src/ai/runtime/agent.service.ts`

Tambah `options: RunOptions = {}` ke signature:

```ts
agentService.generate(userId, chatId, message, options?)
agentService.resume(userId, chatId, interactionId, input, options?)
```

Preserve emergency preflight, ownership, pending interaction validation, terminal-state rules, lock, evidence, safe fallback, interaction lifecycle dan result persistence. Jangan pindah logic ini ke SSE helper. JSON endpoint tetap memakai service yang sama.

```ts
const createRunSignal = (signal?: AbortSignal) => {
  const timeout = AbortSignal.timeout(aiConfig.agent.timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
};
```

### 7.1 Generate

Setelah emergency preflight dan pemeriksaan state dalam lock/lifecycle:

```ts
const signal = createRunSignal(options.signal);
signal.throwIfAborted();
const { agent, evidence } = await createCatHealthAgent(context, input);
signal.throwIfAborted();
const stream = agent.stream({
  prompt: input,
  session: {sessionId:context.chatId,userId:context.userId},
  toolConcurrency: aiConfig.agent.toolConcurrency,
  abortSignal: signal,
});
const outcome = await consumeAgentStream(stream, options.emit);
signal.throwIfAborted();
await options.emit?.({type:'status',message:'Memeriksa hasil dan referensi kesehatan...'});
return this.handleOutcome(context, outcome, evidence);
```

Jangan menempatkan abort check yang menghilangkan static emergency guidance ketika koneksi masih aktif. Timeout/abort tidak menjamin provider atau tools membatalkan side effects. Pastikan lock tidak dilepas sebelum run benar-benar berhenti atau fencing mencegah late writes.

### 7.2 Resume

Native stream resume dari diskusi memakai `agent.stream({continuation,response})`, bukan method buatan `resumeStream()`. Verifikasi bentuk aktual. Setelah interaction claim valid dan emergency detection Phase 5:

```ts
const signal = createRunSignal(options.signal);
signal.throwIfAborted();
const { agent, evidence } = await createCatHealthAgent(context, currentUserInput);
signal.throwIfAborted();
const stream = agent.stream({
  continuation: pending.continuation,
  response: pending.response,
  toolConcurrency: aiConfig.agent.toolConcurrency,
  abortSignal: signal,
});
const outcome = await consumeAgentStream(stream, options.emit);
signal.throwIfAborted();
const result = await this.handleOutcome(context, outcome, evidence);
await interactionService.complete(pending.id);
return result;
```

Tetap dalam `withChatLock`, `withScreeningRun` dan try/catch. Jika error setelah claim, jangan otomatis reset PROCESSING -> PENDING jika side effects mungkin terjadi. Cancel/recover sesuai policy. Cek failure setelah persist result/form tetapi sebelum complete. Jangan mengulang continuation secara otomatis. Current user input harus berasal dari validated form answers yang dikaitkan dengan pertanyaan tersimpan, seperti Phase 5.

## 8. Public outcome projection

`src/ai/streaming/stream.events.ts` — tambah `emitOutcome(raw, emit): Promise<StreamStatus>`.

Kontrak runtime result Phase 5 yang perlu diakomodasi:

```ts
// Conceptual; reuse actual types.
type RuntimeResult =
  | {type:'TEXT'|'SCREENING'|'EMERGENCY'; data: AgentResponse & {references?: Reference[]}; persisted?: boolean; validatedForClinicalUse?: false}
  | {type:'TEXT'; message:string} // legacy safe fallback
  | {type:'FORM'; interactionId:string; interaction:unknown; expiresAt:Date}
  | {type:'BLOCKED'; message:string};
type Reference = {diseaseId:number; diseaseName:string; knowledgeVersion:number; sources:{name:string;url:string}[]};
```

Gunakan Zod schema untuk runtime boundary. Pastikan outer `type` konsisten dengan inner data.type (dan urgency EMERGENCY). Jangan gunakan fallback TEXT untuk malformed EMERGENCY/SCREENING: fail closed dan pertahankan static emergency guidance apabila ada escalation. Hanya safe fallback TEXT legacy boleh dinormalisasi ke AgentResponse empty arrays.

### 8.1 Form projection

Gunakan native `parseAgentInteractionRequest` (cek export SDK aktual), require type `tool-question`, interaction.id sama dengan interactionId, expiry valid. Form harus sudah persisted dan melewati safety/public validation Phase 5. Hanya expose id, text, allowCustom, choices.label/value; jangan raw continuation, model reasoning, metadata internal, atau tool args lain.

```ts
await emit({
  type:'interaction', interactionId:outcome.interactionId,
  expiresAt:outcome.expiresAt.toISOString(),
  questions:interaction.questions.map(question => ({
    id:question.id, text:question.text, allowCustom:question.allowCustom,
    choices:question.choices?.map(choice => ({label:choice.label,value:choice.value})),
  })),
});
return 'WAITING_FOR_USER';
```

Native question shape (`text`, `choices`, `allowCustom`) perlu dicocokkan dengan SDK aktual. Tidak boleh mempercayai field dari client sebagai canonical question. Gunakan safe projection yang sama pada JSON endpoint dan GET pending interaction, agar recovery tidak membocorkan field internal.

### 8.2 Blocked

```ts
await emit({type:'error',code:'MEDICAL_VALIDATION_BLOCKED',
  message:'Informasi belum dapat diverifikasi. Silakan hubungi dokter hewan jika kondisi kucing mengkhawatirkan.'});
return 'BLOCKED';
```

Jangan tampilkan raw reason, tool result, invalid candidates. Emergency escalation harus dipetakan ke static emergency result terlebih dahulu oleh runtime Phase 5.

### 8.3 Result

Parse `agentResponseSchema` dan project allowlist output. Resolve references melalui Phase 5, bukan melakukan retrieval baru pada SSE helper. Validate reference structure dan HTTP(S) URL; filter null URL. Rancangan `referencesSchema`:

```ts
const referencesSchema = z.array(z.object({
  diseaseId:z.number().int().positive(), diseaseName:z.string(),
  knowledgeVersion:z.number().int(),
  sources:z.array(z.object({name:z.string(),url:z.url({protocol:/^https?$/})})),
}));
```

Emit `{type:'result',data:{...publicValidatedData,references}}`; status EMERGENCY bila data.type EMERGENCY, selain itu COMPLETED. Jika ada persisted:false pada emergency, jangan membuang flag sehingga UI keliru mengira hasil sudah tersimpan. Tambahkan field publik eksplisit yang minimal pada schema bila diperlukan. Jangan menyebarkan seluruh outcome via spread tanpa projection. Pertahankan `validatedForClinicalUse:false` untuk draft/technical screening; UI tidak boleh menyatakan diagnosis atau clinical clearance.

## 9. Hono SSE helper

`src/shared/utils/sse.ts`

```ts
import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { emitOutcome } from '@/ai/streaming/stream.events';
import type { ChatStreamEvent, RunOptions } from '@/ai/streaming/stream.types';

type StreamOperation = (options:RunOptions)=>Promise<unknown>;
export const createChatSSE = (c:Context,operation:StreamOperation) => {
  c.header('Cache-Control','no-cache, no-transform');
  c.header('X-Accel-Buffering','no');
  return streamSSE(c,async stream => {
    const controller = new AbortController();
    let sequence = 0;
    stream.onAbort(()=>controller.abort());
    const emit = async (event:ChatStreamEvent) => {
      controller.signal.throwIfAborted();
      await stream.writeSSE({id:String(++sequence),event:event.type,data:JSON.stringify(event)});
    };
    try {
      await emit({type:'run_start'});
      const result = await operation({signal:controller.signal,emit});
      const status = await emitOutcome(result,emit);
      await emit({type:'run_end',status});
    } catch(error) {
      if(controller.signal.aborted || stream.aborted) return;
      console.error('[Chat Stream Error]',{name:error instanceof Error?error.name:'UnknownError'});
      await emit({type:'error',code:'STREAM_FAILED',message:'Proses tidak dapat diselesaikan. Periksa kembali kondisi konsultasi sebelum mencoba lagi.'});
      await emit({type:'run_end',status:'FAILED'});
    }
  });
};
```

Setelah headers terkirim, HTTP status tidak dapat diubah untuk error runtime; gunakan safe error event dan terminal status. Auth, invalid HTTP schema, ownership, dan development-only gate sebaiknya ditolak sebelum SSE dibuka agar status HTTP benar. Pending interaction check harus tetap setelah emergency preflight (jangan memindah ke route). Validate Hono onAbort/write failure semantics; jika write gagal saat catch, stop/cleanup tanpa recursive emit. Jangan log raw exception body, patient text, credentials, continuation, atau reasoning.

Event IDs hanya lokal per stream, bukan durable replay cursor. Tidak menerima Last-Event-ID sebagai jaminan resume. Tambahkan heartbeat bila diperlukan oleh deployment; gunakan comment/ping yang aman, serialize writes, cleanup timer pada abort/end, dan periksa idle timeout Bun/proxy/hosting. Heartbeat dan replay bukan bagian baseline code sebelumnya; laporkan jika belum diterapkan.

## 10. Chat service integration

`src/modules/chat/chat.service.ts` tambah `options: RunOptions = {}` untuk `sendMessage` dan `answerInteraction`.

```ts
async sendMessage(userId:string,chatId:string,message:string,options:RunOptions={}) {
  assertAgentDevelopment();
  const result=await agentService.generate(userId,chatId,message,options);
  await prisma.chat.updateMany({where:{id:chatId,userId},data:{updatedAt:new Date()}});
  return result;
}
async answerInteraction(userId:string,chatId:string,interactionId:string,input:InteractionAnswerInput,options:RunOptions={}) {
  assertAgentDevelopment();
  const result=await agentService.resume(userId,chatId,interactionId,input,options);
  await prisma.chat.updateMany({where:{id:chatId,userId},data:{updatedAt:new Date()}});
  return result;
}
```

Koreksi integrasi: `updatedAt` bookkeeping failure setelah emergency response atau successful final persistence tidak boleh menyembunyikan hasil yang sudah aman atau membuat client otomatis menjalankan ulang tool. Tangani best-effort/typed recovery dan laporkan. Reuse CRUD/history/pending endpoints Phase 4. Public history hanya approved content, bukan semua raw assistant memory. Production restriction berlaku untuk JSON dan SSE; jangan hapus.

## 11. Chat routes

`src/modules/chat/chat.route.ts`: tambah import `createChatSSE` dari `@/shared/utils/sse`. Existing `chatRoute.use('*',authMiddleware)` tetap berlaku. Gunakan existing HTTP schemas. Pastikan development restriction juga diverifikasi sebelum stream dibuka (service defense-in-depth tetap ada).

```ts
chatRoute.post('/:chatId/messages/stream',
  validate('param',chatSchema.params),
  validate('json',chatSchema.sendMessage),
  async c=>{
    const userId=c.get('userId');
    const {chatId}=c.req.valid('param');
    const {message}=c.req.valid('json');
    await chatService.findById(userId,chatId);
    // development-only preflight here; reuse existing guard
    return createChatSSE(c,options=>chatService.sendMessage(userId,chatId,message,options));
  });
chatRoute.post('/:chatId/interactions/:interactionId/stream',
  validate('param',chatSchema.interactionParams),
  validate('json',chatSchema.answerInteraction),
  async c=>{
    const userId=c.get('userId');
    const {chatId,interactionId}=c.req.valid('param');
    const input=c.req.valid('json');
    await chatService.findById(userId,chatId);
    // development-only preflight here; reuse existing guard
    return createChatSSE(c,options=>chatService.answerInteraction(userId,chatId,interactionId,input,options));
  });
```

| Method | Path (prefix `/api/v1`) | Response |
| --- | --- | --- |
| POST | `/chats/:chatId/messages` | JSON, debugging/compatibility |
| POST | `/chats/:chatId/messages/stream` | SSE, new |
| POST | `/chats/:chatId/interactions/:interactionId` | JSON |
| POST | `/chats/:chatId/interactions/:interactionId/stream` | SSE, new |
| GET | `/chats/:chatId/interactions/pending` | JSON, public projection |
| GET | `/chats/:chatId/messages` | JSON, safe history |
| GET | `/screenings/chat/:chatId` | JSON, screening state |

Tidak mengubah module registry jika Chat module sudah terdaftar. Endpoint SSE harus punya authentication, validation, ownership, rate limiting yang sama; pertimbangkan limiter khusus agent bila ada. Jangan membuat jalur yang menghindari Phase 5.

## 12. SSE wire format

Contoh fiktif (bukan hasil real LLM):

```text
id: 1
event: run_start
data: {"type":"run_start"}

id: 2
event: tool_start
data: {"type":"tool_start","tool":"get_cat_profile","message":"Memeriksa profil kucing..."}

id: 3
event: tool_end
data: {"type":"tool_end","tool":"get_cat_profile","message":"Pemeriksaan profil selesai."}

id: 4
event: tool_start
data: {"type":"tool_start","tool":"search_diseases","message":"Mencari referensi kesehatan..."}

id: 5
event: tool_end
data: {"type":"tool_end","tool":"search_diseases","message":"Pencarian referensi selesai."}

id: 6
event: interaction
data: {"type":"interaction","interactionId":"demo","questions":[{"id":"vomiting_frequency","text":"Berapa kali Milo muntah?","allowCustom":false,"choices":[{"label":"1 kali","value":"once"},{"label":"Tidak tahu","value":"unknown"}]}],"expiresAt":"2026-12-13T08:00:00Z"}

id: 7
event: run_end
data: {"type":"run_end","status":"WAITING_FOR_USER"}

```

Expiry/ID/options hanya ilustrasi. Setelah WAITING_FOR_USER, close request; agent tidak terus berjalan menunggu jawaban. POST resume membuka stream baru dengan event IDs lokal baru.

## 13. Generative UI contract (untuk Phase 8)

Generative UI adalah data-driven component selection, bukan model menghasilkan kode UI bebas.

| Event/response | Component |
| --- | --- |
| `result.data.type=TEXT` | ChatMessage |
| `interaction` | DynamicQuestionForm |
| `result.data.type=SCREENING` | ScreeningResultCard |
| `result.data.type=EMERGENCY` | EmergencyAlert (priority, jangan sembunyikan karena form pending) |
| `tool_start` / `tool_end` / status / guardrail | ToolProgress |
| `error` | ErrorMessage |

Dynamic question form render 1–4 pertanyaan sesuai native interaction. Radio/single choice jika ada choices, free text jika didukung, `allowCustom` mengikuti SDK schema aktual. Pertahankan unknown option apabila tersedia; jangan default user memilih gejala positif/negatif. Disable duplicate submit saat run aktif. Client mengirim ID dan value asli, backend memvalidasi ulang.

```json
{
  "type":"interaction",
  "interactionId":"interaction-demo",
  "questions":[{
    "id":"vomiting_frequency",
    "text":"Berapa kali Milo muntah?",
    "allowCustom":false,
    "choices":[
      {"label":"1 kali","value":"once"},
      {"label":"2–3 kali","value":"multiple"},
      {"label":"Lebih dari 3 kali","value":"repeated"},
      {"label":"Tidak tahu","value":"unknown"}
    ]
  }],
  "expiresAt":"2026-12-13T08:00:00Z"
}
```

Submit ke `/chats/:chatId/interactions/:interactionId/stream`:

```json
{"type":"tool-question","answers":[{"questionId":"vomiting_frequency","value":"repeated"}]}
```

ID/value contoh fiktif. Gunakan pertanyaan dan pilihan aktual dari backend. Jangan generate treatment dari UI. Screening card menampilkan gejala yang dilaporkan, kemungkinan kondisi (bukan diagnosis), supporting signs, missing info, recommendations, warnings, reference URLs yang disediakan backend, dan uncertainty. Jika hasil belum cukup, tampilkan limited TEXT. Similarity score bukan probability. Render model text sebagai teks/sanitized markdown, bukan unsafe HTML. Emergency alert gunakan safe guidance dari backend; form UI harus tetap menyediakan akses untuk melaporkan kondisi baru/darurat.

## 14. Frontend consumer example (reference only)

Frontend belum ditetapkan. Contoh ini adalah kontrak integrasi, bukan instruksi menginstal dependency ke backend atau membangun frontend lengkap sekarang. Browser `EventSource` tidak langsung cocok karena POST body dan Authorization Bearer. Gunakan fetch + SSE parser, misalnya `eventsource-parser` dengan versi terpasang yang sesuai.

```ts
import {createParser} from 'eventsource-parser';
import type {ChatStreamEvent} from '@/types/chat-stream';

type StreamInput={endpoint:string;accessToken:string;body:unknown;signal:AbortSignal;onEvent:(event:ChatStreamEvent)=>void};
export const openChatStream=async({endpoint,accessToken,body,signal,onEvent}:StreamInput)=>{
  const response=await fetch(endpoint,{
    method:'POST',headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json',Accept:'text/event-stream'},
    body:JSON.stringify(body),signal,
  });
  if(!response.ok||!response.body) throw new Error('Unable to open chat stream');
  if(!response.headers.get('Content-Type')?.includes('text/event-stream')) throw new Error('Invalid stream response');
  let finished=false;
  const parser=createParser({onEvent(event){
    const data=JSON.parse(event.data) as ChatStreamEvent;
    // Final implementation: runtime Zod validation, not assertion alone.
    if(data.type==='run_end') finished=true;
    onEvent(data);
  }});
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  try{
    while(true){const {done,value}=await reader.read();if(done)break;parser.feed(value);}
    if(!finished)throw new Error('Stream ended without terminal event');
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
};
```

Final frontend must validate runtime event envelope, distinguish explicit abort from network failure, avoid duplicate submission/automatic retry after ambiguous commit, recover backend state, avoid storing tokens insecurely, and handle UI components from trusted projection only. No raw SDK events exposed. CORS/trusted origins needed only when frontend deployment requires it; reuse repo policy.

### 14.1 UI lifecycle

States: ready -> streaming -> waiting / finished / error; waiting -> streaming when user submits valid form; stop/abort -> reload backend state, then derive UI status. `run_end.WAITING_FOR_USER` maps waiting, FAILED/BLOCKED maps error, CANCELLED maps ready after reconciliation, COMPLETED/EMERGENCY maps finished (emergency alert remains visible). Avoid overriding pending emergency alert with stale result. Do not equate successful HTTP stream with final screening.

## 15. Cancellation & recovery

Frontend `AbortController.abort()` -> disconnect -> Hono `stream.onAbort` -> combined AbortSignal -> native agent cancellation. Release lock in finally, only after run is safely terminated. Stop does not rollback earlier tool writes. If client loses connection after result/interaction persistence, reload rather than retry blindly.

Recovery endpoints:

```http
GET /api/v1/chats/:chatId/messages
GET /api/v1/chats/:chatId/interactions/pending
GET /api/v1/screenings/chat/:chatId
```

| Condition | Behavior |
| --- | --- |
| Refresh/reopen chat | load safe history + current state |
| Form pending | restore public question form, same actual ID |
| Form expired | no resume; expire and reconcile screening state |
| Final result persisted | load result snapshot |
| Disconnected before run_end | do not assume success/cancel; reconcile |
| PROCESSING after crash | recovery policy needed; no blind replay |
| Active run concurrent | lock / reject normal run; emergency guidance still possible |

`run_end` CANCELLED only sent if transport remains open and cancellation is known; client abort usually closes transport so no terminal event arrives. Distinguish server timeout (safe failure) from client disconnect. In-memory chat lock single instance; not distributed. Active emergency run cancellation and durable fencing are Phase 5 safety gaps that streaming must not worsen. Document any unresolved race/blocker and keep production disabled.

No stream event persistence or replay on baseline. Native Anvia resumable stream store (`createMemoryResumableStreamStore`, `resumeClientStreamResponse` mentioned in discussion) is an optional later evaluation; verify APIs before use. In-memory resumable store is not durable across restarts. Do not introduce it for MVP without need.

## 16. Native Anvia frontend options (deferred)

Discussion identified packages `@anvia/server`, `@anvia/client`, `@anvia/react`, `@anvia/react-ui`. Evaluate in Phase 8 if React chosen. Native `useChat` expects compatible Anvia client protocol; it cannot be assumed compatible with custom SSE envelope here.

Illustrative native example from discussion, not part of Phase 6 implementation:

```tsx
import {createHttpClientTransport} from '@anvia/client';
import {useChat} from '@anvia/react';
const transport=createHttpClientTransport({endpoint:'/api/chat',format:'jsonl'});
const chat=useChat({transport});
```

Verify exact API and auth/interaction/guardrail/persistence behavior when evaluating. If migrating transport, preserve shared runtime, public safety checks, and no raw medical deltas. Do not introduce two incompatible frontend protocols accidentally. No frontend library decision locked now.

## 17. Database changes

None required. Conversation history via Anvia Memory, working memory via Screening, result snapshot via Screening, form/continuation/answers via AgentInteraction, progress transient per request. No new StreamEvent, ToolCall, GenerativeUI, Message table. If complete approved UI transcript is not possible with current native memory, report gap instead of exposing raw memory or silently adding schema.

## 18. Manual testing commands

Run on development server with fictional data; valid local tokens/UUIDs. `curl -N` prevents curl output buffering.

```bash
curl -N -X POST \
  http://localhost:3000/api/v1/chats/CHAT_ID/messages/stream \
  -H 'Authorization: Bearer ACCESS_TOKEN' \
  -H 'Content-Type: application/json' \
  -H 'Accept: text/event-stream' \
  -d '{"message":"Milo muntah dan tidak mau makan"}'
```

```bash
curl -N -X POST \
  http://localhost:3000/api/v1/chats/CHAT_ID/interactions/INTERACTION_ID/stream \
  -H 'Authorization: Bearer ACCESS_TOKEN' \
  -H 'Content-Type: application/json' \
  -H 'Accept: text/event-stream' \
  -d '{"type":"tool-question","answers":[{"questionId":"vomiting_frequency","value":"repeated"}]}'
```

Use actual interaction IDs and all required answers. Do not send real medical case or paid model calls without permission. Local fake streams/outcomes may be used to test projection, terminal event ordering, and cancellation without live LLM, but label them mocks; do not claim real integration verified.

## 19. Acceptance criteria

- [ ] Native `agent.stream` for generate and streaming resume; installed SDK API verified; single consumer; no duplicate agent loop.
- [ ] JSON and SSE share same runtime, evidence, guardrails, ownership, state transitions and persistence.
- [ ] Two authenticated SSE POST routes; HTTP validation/ownership/development gate before streaming.
- [ ] Public event envelope stable and allowlisted. No raw reasoning, arguments/results, continuation, model deltas, or raw exception.
- [ ] Tool progress safe fixed messages; failed tool not presented as verified success.
- [ ] Final result emitted only after native guardrails + backend checks + appropriate persistence. Static emergency remains available on persistence failure.
- [ ] Form event only after safe projection and persistence, closes stream with WAITING_FOR_USER.
- [ ] Form answer resume uses native validation and atomic claim; no automatic duplicate resume.
- [ ] Cancellation/timeout propagated; lock cleanup and safe failure/reconciliation. No rollback guarantee.
- [ ] REST recovery returns safe history, pending public form, screening state. No automatic replay claimed.
- [ ] No schema changes or new backend dependency unless approved; no Phase 8 implementation.
- [ ] Production restriction retained; `validatedForClinicalUse:false` preserved as applicable.
- [ ] Typecheck/tests run when possible, failures/blockers reported.

## 20. Test matrix

| Case | Expected |
| --- | --- |
| Normal fictional message | run_start, optional progress, validated result, run_end COMPLETED |
| Agent asks questions | persisted safe interaction, run_end WAITING_FOR_USER, close |
| Submit valid form | new stream, resume shared runtime, possible refined retrieval |
| Duplicate/expired interaction | reject safely, no repeated side effects |
| Cross-user chat | 404 before SSE / agent call |
| Invalid HTTP payload | 400 before stream |
| Production request | reject before stream |
| LLM timeout / Qdrant failure | safe error/fallback; no unverified medical result |
| Citation invalid/stale | blocked/fallback; no raw model text |
| Emergency with pending form | static guidance, no pending 409 before guidance |
| Emergency with DB persist failure | safe emergency event, persistence status false |
| Raw reasoning / text_delta / tool result | never appears on wire |
| Malformed output/form | fail closed; no unsafe payload |
| Stop / disconnect | abort propagated, reconcile persisted state |
| Network cut after commit | reload pending/result; no blind retry |
| SSE write error | cleanup without recursive write failures |
| Slow stream / idle | deployment timeout/heartbeat gap evaluated |
| History restore | no rejected/raw assistant content or continuation |

## 21. Known limitations / corrections to discuss in implementation report

These are additional handoff checks, not claims they were implemented in the original conversation:

- Phase 5 medical validation is baseline only; question safety, clinical entailment, complete emergency detection, medical review and evaluation remain unfinished. Streaming does not make the application clinically safe.
- Runtime/persistence races: active emergency vs in-flight normal run, late tool writes, stale outputs, continuation crash recovery, partial commit after disconnect. Need fencing/durable recovery for production. A process-local lock alone is insufficient.
- Production and authorization preflight should be before opening SSE; pending check must remain after emergency detection. Preserve development-only guard in services too.
- `emitOutcome` must not discard emergency `persisted:false` or screening validation flags. Validate outer/inner type coherence, references, and form fields; use one public projection across JSON/SSE/recovery.
- Anvia Memory is not automatically a safe approved transcript; do not reveal blocked content on history endpoints. Do not silently create additional tables.
- Native event signatures, streaming result/abort semantics, structured output buffering, and question choice shapes need confirmation against installed SDK. No compilation or live stream run performed in the conversation.
- Custom SSE is a deliberate MVP transport decision. Native frontend protocol and stream replay remain optional later work; do not pretend custom events work directly with Anvia useChat.

## 22. Completion report

Report files created/changed, two new endpoints, shared runtime updates, native SDK APIs confirmed, projection/cancellation design, test/typecheck results actually obtained, and outstanding safety/operational issues. Do not claim production-ready or real integration verified without evidence. Keep development-only.

Next phase: Phase 7 — Agent Evaluation (retrieval Hit Rate/Recall/MRR, tool calling, query refinement, discriminative questioning, groundedness, clinical safety, latency/token usage, observability, regression). Do not implement it automatically.
