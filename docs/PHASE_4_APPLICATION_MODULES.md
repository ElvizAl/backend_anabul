# Phase 4 — Application Modules

Implementation handoff untuk Codex — AI Cat Health Agent

## 0. Instruksi untuk Codex

Implementasikan Phase 4 di repository yang sedang terbuka, berdasarkan kontrak di dokumen ini. Ini adalah handoff teknis dari diskusi desain sebelumnya, bukan bukti bahwa Phase 1–3 telah terpasang atau lulus pengujian.

1. Inspect repository dahulu: baca `AGENTS.md` jika ada, `package.json`, lockfile, `tsconfig.json`, `prisma/schema.prisma`, module registry, middleware, dan implementasi AI runtime yang sudah ada. Periksa working tree; pertahankan perubahan pengguna.
2. Gunakan kode Phase 1–3 yang aktual. Jangan menulis ulang authentication, agent loop, vector search, memory adapter, knowledge ingestion, atau mengganti library hanya untuk mengikuti contoh di dokumen ini.
3. Cocokkan API SDK Anvia dengan versi yang terpasang (types/source/dokumentasi versi terkait). Contoh nama method dan bentuk data di dokumen ini berasal dari rancangan percakapan dan belum diverifikasi lewat compilation. Jika kontrak aktual berbeda, adaptasi secara minimal dan laporkan.
4. Implementasikan Cat, Chat, Screening module dan daftarkan pada registry. Lakukan perubahan kecil pada runtime jika diperlukan untuk lock dan status. Jangan mengerjakan Phase 5–8 tanpa instruksi baru.
5. Jalankan pemeriksaan yang tersedia, minimal `bun run typecheck` (atau perintah aktual repo) dan `prisma validate` jika relevan. Gunakan database development terisolasi dan kasus fiktif untuk pengujian. Jangan menjalankan migration destruktif, reset DB, ingestion berbayar, atau panggilan LLM nyata tanpa izin yang sesuai.
6. Laporkan file yang dibuat/diubah, endpoint, hasil checks yang benar-benar dijalankan, mismatch API, dan blocker. Jangan mengklaim selesai jika belum diuji. Bila Phase 1–3 ternyata belum tersedia, laporkan dependency yang kurang; jangan diam-diam mengganti arsitektur atau membuat mock seolah integrasi sudah berjalan.

## 1. Konteks dan keputusan yang harus dipertahankan

Project: AI Cat Health Agent untuk edukasi kesehatan kucing dan skrining awal, bukan diagnosis definitif.

- Bun, TypeScript strict, Hono.js, Zod 4, Prisma 7 + PostgreSQL.
- Module Driven Architecture: setiap module menggunakan `*.route.ts`, `*.schema.ts`, `*.service.ts`. Tidak ada controller/repository layer tambahan.
- Prefix REST API `/api/v1`; reuse response helper, auth middleware, generic validation, global error handler dari Phase 1.
- Native First, Custom When Necessary. Gunakan fitur Anvia yang sudah ada.
- Single Controlled Agent, DeepSeek Flash melalui OpenAI-compatible gateway yang configurable; jangan hard-code model ID atau mengubah provider pada Phase 4.
- Knowledge base Qdrant `cat_diseases`, 50 target dokumen, OpenAI `text-embedding-3-small` 1536 dimensi, dense cosine similarity, topK 10 broad / 5 refined. Tidak ada semantic caching, hybrid search, reranking, multi-agent, MCP, atau vector memory.
- Enam tools: `get_cat_profile`, `search_diseases` (native `createVectorSearchTool`), `get_disease_details`, `update_screening_context`, `assess_screening_context`, `ask_questions` (native `createQuestionTool`). Jangan menambahkan tools untuk Phase 4.
- Conversation memory menggunakan Anvia Prisma Memory. Scope: `{ sessionId: chat.id, userId: authenticatedUserId }`.
- Working memory klinis ada di `Screening.workingMemory` (JSON PostgreSQL). Continuation form ada di `AgentInteraction`. Penyakit ada di Qdrant, bukan tabel PostgreSQL.
- Jangan tambah tabel `Message`, `Disease`, atau `WorkingMemory` pada fase ini. Jika history native tidak memenuhi kebutuhan UI, laporkan gap untuk fase berikutnya; jangan menambah model tanpa persetujuan.
- Chat edukasi boleh tanpa Cat; hanya knowledge tools. Chat skrining membutuhkan profil Cat, dan memiliki satu Screening. Satu Chat maksimal satu Screening; profil Cat tidak bisa diganti di tengah chat. Untuk kasus baru buat chat baru.
- Emergency guidance tidak boleh bergantung pada profil lengkap, retrieval, atau form. Medical guardrails belum selesai; Phase 4 hanya development dengan data fiktif. Jangan membuka agent endpoint untuk production atau pengguna nyata.

## 2. Dependency dari Phase 1–3

Nama/path berikut merupakan kontrak desain. Sesuaikan dengan repo aktual, bukan membuat duplikat.

| Dependency | Kontrak yang diharapkan |
| --- | --- |
| `@/lib/prisma` | singleton `prisma`, Prisma 7 adapter-pg |
| `@/lib/memory` | singleton `memory`, Anvia PrismaMemoryStore |
| `@/config/env` | `env.NODE_ENV` |
| `@/shared/types/app.type` | `AppEnv`, Variables `userId`, `sessionId`, `role` |
| `@/shared/middlewares/auth.middleware` | `authMiddleware`, userId dari session terverifikasi |
| `@/shared/middlewares/validate.middleware` | `validate('json' \| 'param' \| 'query', schema)` |
| `@/shared/errors/app.error` | `new AppError(status, message)` |
| `@/shared/utils/response` | `success(data)` menghasilkan `{success:true,data}` |
| Global error handler | P2002 -> 409; P2025 -> 404; P2003 -> 409 |
| `@/ai/runtime/agent.service` | `agentService.generate(userId, chatId, message)`; `agentService.resume(userId, chatId, interactionId, input)` |
| `@/ai/runtime/interaction.service` | persistence, expiry, native response validation, atomic claim, complete/cancel |
| `@/ai/context/context.schema` | `AgentContext`, `workingMemorySchema` |
| `@/ai/schemas/response.schema` | `agentResponseSchema`, final draft type TEXT/SCREENING/EMERGENCY |

Runtime Phase 3 mengembalikan bentuk konseptual berikut (cek tipe aktual):

```ts
type AgentRuntimeResult =
  | {
      type: 'TEXT' | 'SCREENING' | 'EMERGENCY';
      data: AgentResponse;
      usage?: unknown;
      validatedForClinicalUse: false;
    }
  | { type: 'FORM'; interactionId: string; interaction: unknown; expiresAt: Date }
  | { type: 'BLOCKED'; message: string };
```

`AgentResponse` existing memuat `type`, `message`, `urgency`, `possibleConditions` (diseaseId/name/explanation/supportingSigns/missingInformation), `recommendations`, `warnings`, `referenceDiseaseIds`. Ini draft, bukan hasil medis tervalidasi. Jangan mengubah structured output schema pada fase ini.

## 3. Database contract (reuse schema Phase 3)

Tidak ada migration baru yang direncanakan jika Phase 3 sudah diimplementasikan. Pertahankan model Auth `User`, `Session`, `RefreshToken` dan model generated Anvia. Berikut model aplikasi yang dibutuhkan; ini referensi, bukan instruksi untuk mengganti seluruh schema.

```prisma
enum CatGender {
  MALE
  FEMALE
  UNKNOWN
}

enum VaccinationStatus {
  COMPLETE
  INCOMPLETE
  UNVACCINATED
  UNKNOWN
}

enum ScreeningStatus {
  COLLECTING
  ANALYZING
  WAITING_FOR_USER
  COMPLETED
  EMERGENCY
  CANCELLED
}

enum UrgencyLevel {
  LOW
  MODERATE
  HIGH
  EMERGENCY
  UNKNOWN
}

enum InteractionStatus {
  PENDING
  PROCESSING
  COMPLETED
  EXPIRED
  CANCELLED
}

model Cat {
  id                String            @id @default(uuid())
  userId            String
  name              String
  breed             String?
  gender            CatGender         @default(UNKNOWN)
  birthDate         DateTime?
  weight            Float?
  isNeutered        Boolean?
  vaccinationStatus VaccinationStatus @default(UNKNOWN)
  medicalHistory    String?
  user              User              @relation(fields: [userId], references: [id], onDelete: Cascade)
  chats             Chat[]
  createdAt         DateTime          @default(now())
  updatedAt         DateTime          @updatedAt
  @@index([userId])
}

model Chat {
  id           String             @id @default(uuid())
  userId       String
  catId        String?
  title        String             @default("New Chat")
  user         User               @relation(fields: [userId], references: [id], onDelete: Cascade)
  cat          Cat?               @relation(fields: [catId], references: [id], onDelete: Restrict)
  screening    Screening?
  interactions AgentInteraction[]
  createdAt    DateTime           @default(now())
  updatedAt    DateTime           @updatedAt
  @@index([userId, updatedAt])
  @@index([catId])
}

model Screening {
  id                      String          @id @default(uuid())
  chatId                  String          @unique
  status                  ScreeningStatus @default(COLLECTING)
  urgency                 UrgencyLevel?
  workingMemory           Json            @default("{}")
  contextVersion          Int             @default(0)
  retrievedContextVersion Int?
  clarificationRounds     Int             @default(0)
  result                  Json?
  chat                    Chat            @relation(fields: [chatId], references: [id], onDelete: Cascade)
  completedAt             DateTime?
  createdAt               DateTime        @default(now())
  updatedAt               DateTime        @updatedAt
}

model AgentInteraction {
  id            String            @id @default(uuid())
  chatId        String
  interactionId String            @unique
  status        InteractionStatus @default(PENDING)
  interaction   Json
  continuation  Json?
  answers       Json?
  expiresAt     DateTime
  completedAt   DateTime?
  chat          Chat              @relation(fields: [chatId], references: [id], onDelete: Cascade)
  createdAt     DateTime          @default(now())
  updatedAt     DateTime          @updatedAt
  @@index([chatId, status])
  @@index([expiresAt])
}
```

`User` mempunyai backrelation `cats Cat[]` dan `chats Chat[]`. Model `AgentMemorySession`, `AgentMemoryMessage`, `AgentMemoryError` (atau schema yang dihasilkan adapter aktual) dikelola generator Anvia, tidak ditulis ulang.

## 4. File yang harus dibuat/diubah

```text
src/
├── modules/
│   ├── auth/                         # existing, keep
│   ├── user/                         # existing, keep
│   ├── session/                      # existing, keep
│   ├── cat/
│   │   ├── cat.schema.ts
│   │   ├── cat.service.ts
│   │   └── cat.route.ts
│   ├── chat/
│   │   ├── chat.schema.ts
│   │   ├── chat.service.ts
│   │   └── chat.route.ts
│   ├── screening/
│   │   ├── screening.schema.ts
│   │   ├── screening.service.ts
│   │   └── screening.route.ts
│   └── index.ts                      # register 3 modules
└── ai/runtime/
    ├── agent.service.ts              # export existing lock + lifecycle patch
    └── interaction.service.ts        # reuse; change only if necessary
```

`app.ts` dan `index.ts` tidak perlu diubah jika sudah mount registry `/api/v1`.

## 5. Cat Module — full implementation contract

### cat.schema.ts

Gunakan schema dasar berikut. Koreksi dari diskusi terakhir: default gender/vaccination **hanya pada create**, bukan schema dasar yang dipakai PATCH, karena Zod 4 bisa menerapkan default pada field optional.

```ts
import { z } from 'zod';

const catProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  breed: z.string().trim().max(100).nullable().optional(),
  gender: z.enum(['MALE', 'FEMALE', 'UNKNOWN']),
  birthDate: z.iso.date().refine(
    value => value <= new Date().toISOString().slice(0, 10),
    'Birth date cannot be in the future',
  ).nullable().optional(),
  weight: z.number().positive().nullable().optional(),
  isNeutered: z.boolean().nullable().optional(),
  vaccinationStatus: z.enum(['COMPLETE', 'INCOMPLETE', 'UNVACCINATED', 'UNKNOWN']),
  medicalHistory: z.string().trim().max(3000).nullable().optional(),
}).strict();

export const catSchema = {
  params: z.object({ catId: z.uuid() }),
  create: catProfileSchema.extend({
    gender: catProfileSchema.shape.gender.default('UNKNOWN'),
    vaccinationStatus: catProfileSchema.shape.vaccinationStatus.default('UNKNOWN'),
  }),
  update: catProfileSchema.partial().refine(
    value => Object.keys(value).length > 0,
    'At least one field is required',
  ),
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
};

export type CreateCatInput = z.infer<typeof catSchema.create>;
export type UpdateCatInput = z.infer<typeof catSchema.update>;
export type CatQuery = z.infer<typeof catSchema.query>;
```

### cat.service.ts

Export `catService` dengan method berikut:

| Method | Implementation |
| --- | --- |
| `create(userId, input)` | `prisma.cat.create`, spread validated input, userId server-side, convert birthDate string to Date atau null |
| `findAll(userId, query)` | filter userId, `skip=(page-1)*limit`, `take=limit`, sort createdAt desc + id desc; findMany dan count melalui `$transaction` |
| `findById(userId, catId)` | findFirst where id+userId; 404 jika tidak ditemukan |
| `update(userId, catId, input)` | update where id+userId (cek Prisma type); ubah hanya field yang diberikan, birthDate omitted -> no change, null -> clear, string -> Date |
| `remove(userId, catId)` | delete where id+userId; jika masih ada chat, FK Restrict -> 409; return `{ message: 'Cat deleted' }` |

List response:

```ts
{ items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } }
```

Weight dalam kg, umur dihitung dari birthDate. Jangan simpan age terpisah. Jangan menerima userId dari body.

### cat.route.ts

`export const catRoute = new Hono<AppEnv>()`; pasang `catRoute.use('*', authMiddleware)` sebelum routes.

| Method/path relatif | Validator | Service | Status |
| --- | --- | --- | --- |
| POST `/` | json create | create | 201 |
| GET `/` | query query | findAll | 200 |
| GET `/:catId` | param params | findById | 200 |
| PATCH `/:catId` | param params + json update | update | 200 |
| DELETE `/:catId` | param params | remove | 200 |

Selalu `c.get('userId')`, `c.req.valid(...)`, `c.json(success(data), status)`. Error ditangani middleware global.

## 6. Chat Module — full implementation contract

### chat.schema.ts

```ts
import { z } from 'zod';

export const chatSchema = {
  params: z.object({ chatId: z.uuid() }),
  interactionParams: z.object({
    chatId: z.uuid(),
    interactionId: z.string().min(1).max(256),
  }),
  create: z.object({
    catId: z.uuid().optional(),
    title: z.string().trim().min(1).max(100).optional(),
  }).strict(),
  update: z.object({
    title: z.string().trim().min(1).max(100),
  }).strict(),
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
  sendMessage: z.object({
    message: z.string().trim().min(1).max(4000),
  }).strict(),
  answerInteraction: z.object({
    type: z.literal('tool-question'),
    answers: z.array(z.object({
      questionId: z.string().min(1).max(256),
      value: z.string().trim().min(1).max(2000),
    }).strict()).min(1).max(4),
  }).strict(),
};

export type CreateChatInput = z.infer<typeof chatSchema.create>;
export type ChatQuery = z.infer<typeof chatSchema.query>;
export type InteractionAnswerInput = z.infer<typeof chatSchema.answerInteraction>;
```

HTTP schema hanya validasi awal. Native Anvia parser dan assertion terhadap interaction asli tetap wajib dilakukan di runtime. Jika versi SDK aktual menggunakan bentuk jawaban berbeda, selaraskan dengan types aktual dan laporkan.

### chat.service.ts

Export `chatService`. Gunakan select publik bersama:

```ts
const chatSelect = {
  id: true, title: true, catId: true,
  cat: { select: { id: true, name: true, breed: true, gender: true } },
  screening: { select: { id: true, status: true, urgency: true } },
  createdAt: true, updatedAt: true,
} as const;
```

Implementasi method:

- `create(userId, input)`: bila ada catId, `await catService.findById(userId, input.catId)` untuk ownership. `prisma.chat.create({data:{userId,catId:input.catId,title:input.title ?? 'New Chat',screening:input.catId ? {create:{}} : undefined},select:chatSelect})`. Nested write harus atomik. Tanpa catId, tidak ada Screening.
- `findAll(userId, query)`: pola pagination Cat Module, filter userId, order updatedAt desc + id desc, select `chatSelect`.
- `findById(userId, chatId)`: findFirst id+userId, select `chatSelect`, jika null -> AppError 404.
- `update(userId, chatId, title)`: update scoped id+userId, hanya title, select `chatSelect`.
- `getHistory(userId, chatId)`: lihat bagian History di bawah.
- `sendMessage(userId, chatId, message)`: guard development, panggil `agentService.generate(userId, chatId, message)`; setelah berhasil update timestamp Chat scoped id+userId; return hasil runtime tanpa mengirim continuation atau raw internal state.
- `getPendingInteraction(userId, chatId)`: cek ownership via findById, query latest `AgentInteraction` status PENDING, expiresAt > now; select hanya `interactionId`, `interaction`, `expiresAt`, `createdAt`; return null jika tidak ada. Tidak mengirim `continuation`, `answers` internal, atau raw runtime state.
- `answerInteraction(userId, chatId, interactionId, input)`: guard development, panggil `agentService.resume(userId, chatId, interactionId, input)`, update timestamp Chat scoped id+userId, return hasil runtime.
- `remove(userId, chatId)`: gunakan shared `withChatLock` (lihat runtime patch), cek ownership, `await memory.clear({scope:{sessionId:chatId,userId}})` sesuai API aktual, kemudian `prisma.chat.delete({where:{id:chatId,userId}})`; return `{message:'Chat deleted'}`. Cascade menghapus Screening dan AgentInteraction. Jangan menghapus Cat. Jangan menjalankan clear pada scope yang tidak dimiliki user. Catatan: memory.clear + delete belum atomic; laporkan failure dan jangan mengklaim penghapusan sukses jika salah satunya gagal.

Guard development yang disepakati:

```ts
const assertAgentDevelopment = () => {
  if (env.NODE_ENV === 'production') {
    throw new AppError(503, 'Agent is not ready for clinical use');
  }
};
```

Panggil sebelum generate dan resume. Ini bukan medical guardrail; jangan expose server development ke pengguna nyata. Jangan melepas guard pada fase ini.

### Conversation history (native-first)

Gunakan native `memory.load({ scope: { sessionId: chatId, userId } })` jika signature tersedia pada versi terpasang. Pastikan scope identik dengan generate/resume. Periksa apakah result berupa array atau object yang memiliki messages; jangan menebak atau cast `any` untuk melewati type error. Bila tidak tersedia, cari API native yang setara dan laporkan mismatch.

Target history response `{items:[{position,role,content}],total}`. Proyeksikan hanya user-facing text; jangan mengirim system messages, reasoning, tool arguments/results, provider metadata, continuation, profile snapshot internal, atau JSON mentah yang mengandung state internal. Untuk assistant structured output, jika `agentResponseSchema.safeParse(JSON.parse(text))` sukses, tampilkan hanya `parsed.data.message`. Jangan tampilkan raw JSON jika merupakan runtime payload yang tidak dikenali. Filter pesan kosong. Pertahankan posisi urut asli. Batasi 100 pesan visible terakhir (batas proyeksi UI, bukan batas context LLM). `total` jumlah pesan visible dari hasil load yang benar-benar tersedia.

Catatan dari diskusi: bentuk proyeksi ini belum transcript UI lengkap (form lama, jawaban form, kartu hasil, status tool, timestamps). Pending form dipulihkan melalui endpoint khusus. Jangan menambah Message table atau mengklaim full history restoration sudah selesai. Jika library tidak bisa membedakan user-facing dan internal text secara aman, fail closed/omit blok tersebut dan laporkan gap.

### chat.route.ts

`export const chatRoute = new Hono<AppEnv>()`, `chatRoute.use('*', authMiddleware)`.

| Method/path relatif | Validators | Service | Status |
| --- | --- | --- | --- |
| POST `/` | json create | create | 201 |
| GET `/` | query query | findAll | 200 |
| GET `/:chatId` | param params | findById | 200 |
| PATCH `/:chatId` | param params + json update | update(title) | 200 |
| DELETE `/:chatId` | param params | remove | 200 |
| GET `/:chatId/messages` | param params | getHistory | 200 |
| POST `/:chatId/messages` | param params + json sendMessage | sendMessage(message) | 200 |
| GET `/:chatId/interactions/pending` | param params | getPendingInteraction | 200 |
| POST `/:chatId/interactions/:interactionId` | param interactionParams + json answerInteraction | answerInteraction | 200 |

Ambil userId dari auth middleware, chatId/interactionId dari validated params, body dari validated JSON. Gunakan response helper global. Jangan jalankan agent tools secara manual di route/service; semua orchestration melalui agentService.

## 7. Screening Module — full implementation contract

Read-only: tidak ada POST/PATCH/DELETE untuk hasil klinis. Screening dibuat melalui nested write Chat. Status, working memory, urgency, result dikelola backend.

### screening.schema.ts

```ts
import { z } from 'zod';

export const screeningSchema = {
  params: z.object({ screeningId: z.uuid() }),
  chatParams: z.object({ chatId: z.uuid() }),
  query: z.object({
    catId: z.uuid().optional(),
    status: z.enum([
      'COLLECTING', 'ANALYZING', 'WAITING_FOR_USER',
      'COMPLETED', 'EMERGENCY', 'CANCELLED',
    ]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
};
export type ScreeningQuery = z.infer<typeof screeningSchema.query>;
```

### screening.service.ts

Reuse generated Prisma types, no `any`.

```ts
const screeningSelect = {
  id: true, chatId: true, status: true, urgency: true,
  workingMemory: true, clarificationRounds: true,
  contextVersion: true, retrievedContextVersion: true,
  result: true, completedAt: true, createdAt: true, updatedAt: true,
  chat: { select: {
    id: true, title: true,
    cat: { select: { id: true, name: true, gender: true, breed: true, weight: true } },
  } },
} as const;
```

Gunakan `Prisma.ScreeningGetPayload<{select: typeof screeningSelect}>` untuk tipe serializer. Parse `workingMemory` melalui `workingMemorySchema` yang sudah ada. `result` hanya boleh dikembalikan sebagai final jika status `COMPLETED` atau `EMERGENCY` dan memang dihasilkan oleh pipeline validasi yang sah; status tersebut belum ditulis sebagai hasil final oleh Phase 4. Selain itu, kembalikan `result: null`. Jangan memberikan klaim validasi medis hanya berdasarkan schema Zod.

Export `screeningService` dengan method:

- `findAll(userId, query)`: where `{status,chat:{userId,catId}}` dengan filter optional; `findMany` dan `count` transaction, order createdAt desc + id desc, pagination sama dengan Cat; map serializer.
- `findById(userId, screeningId)`: where `{id:screeningId,chat:{userId}}`, select, 404 jika tidak ditemukan, serializer.
- `findByChat(userId, chatId)`: where `{chatId,chat:{userId}}`, select, 404 jika tidak ditemukan, serializer.

Jaga invariant kepemilikan Cat dan Chat; jangan mengembalikan profil kucing yang ternyata milik user lain jika ditemukan data tidak konsisten. Jangan kirim internal secrets.

### screening.route.ts

`export const screeningRoute = new Hono<AppEnv>()`; auth middleware untuk seluruh routes.

| Method/path relatif | Validator | Service |
| --- | --- | --- |
| GET `/` | query query | findAll |
| GET `/chat/:chatId` | param chatParams | findByChat |
| GET `/:screeningId` | param params | findById |

Return 200 dengan `success(data)`. Semua query menggunakan userId yang terautentikasi.

## 8. Minimal patch agent runtime

### 8.1 Shared lock

Di `src/ai/runtime/agent.service.ts` export `withChatLock` yang sudah ada. Jangan membuat Set/lock terpisah untuk Chat deletion. Gunakan lock yang sama bagi generate, resume, delete. Ownership harus diperiksa sebelum operasi sensitif dan diverifikasi kembali di dalam lock bila diperlukan. Lock Phase 3 berbasis Set hanya single-process; bukan distributed lock. Jangan menambah Redis atau distributed locking pada Phase 4.

### 8.2 Screening status lifecycle

Gunakan helper berikut (adapt type Prisma yang aktual):

```ts
const withScreeningRun = async <T>(
  context: AgentContext,
  operation: () => Promise<T>,
): Promise<T> => {
  if (!context.screeningId) return operation();

  const where = {
    id: context.screeningId,
    chatId: context.chatId,
    chat: { userId: context.userId },
  };

  await prisma.screening.updateMany({
    where: { ...where, status: { in: ['COLLECTING', 'WAITING_FOR_USER', 'ANALYZING'] } },
    data: { status: 'ANALYZING' },
  });

  try {
    return await operation();
  } finally {
    await prisma.screening.updateMany({
      where: { ...where, status: 'ANALYZING' },
      data: { status: 'COLLECTING' },
    });
  }
};
```

- Dalam `generate`, gunakan helper setelah ownership, chat lock dan pengecekan pending interaction. Bungkus create agent, `agent.generate`, dan handleOutcome. Pertahankan session scope, timeout, toolConcurrency, serta native lifecycle hooks Phase 3.
- Dalam `resume`, gunakan helper setelah `interactionService.claim` sukses, di dalam try/catch dan shared lock. Bungkus create agent, native resume, handleOutcome, `interactionService.complete(pending.id)`. Jika gagal, gunakan cancel seperti Phase 3. Jangan otomatis replay continuation yang mungkin sudah menjalankan tool dengan side effect.
- Interaction baru mengatur status WAITING_FOR_USER melalui interactionService. Helper hanya reset bila status masih ANALYZING; tidak boleh menimpa WAITING_FOR_USER atau status terminal.
- Response biasa atau draft screening kembali ke COLLECTING. Jangan simpan hasil medis final pada Phase 4.
- Periksa case terminal (COMPLETED/EMERGENCY/CANCELLED): jangan mengubah hasil final atau memulai skrining baru secara diam-diam. Kebijakan follow-up kasus final belum ditetapkan.
- Jika expired/cancelled/failed interaction meninggalkan state WAITING_FOR_USER, laporkan dan rapikan secara scoped bila dapat dilakukan tanpa mengubah kontrak runtime. Jangan menyatakan crash recovery durable sudah tersedia.

Flow target:

```text
COLLECTING -> ANALYZING -> WAITING_FOR_USER
                  ^              |
                  +-- resume ----+
ANALYZING -> COLLECTING  (draft atau error recovery dasar)
ANALYZING -> COMPLETED / EMERGENCY  (Phase 5, belum aktif)
```

## 9. Registry dan daftar endpoint

Tambahkan import ketiga route pada `src/modules/index.ts`, pertahankan registry existing:

```ts
modules.route('/auth', authRoute);
modules.route('/users', userRoute);
modules.route('/sessions', sessionRoute);
modules.route('/cats', catRoute);
modules.route('/chats', chatRoute);
modules.route('/screenings', screeningRoute);
```

Total 17 endpoint baru; semua membutuhkan Bearer access token dan prefix `/api/v1`.

| Method | Endpoint |
| --- | --- |
| POST | `/api/v1/cats` |
| GET | `/api/v1/cats` |
| GET | `/api/v1/cats/:catId` |
| PATCH | `/api/v1/cats/:catId` |
| DELETE | `/api/v1/cats/:catId` |
| POST | `/api/v1/chats` |
| GET | `/api/v1/chats` |
| GET | `/api/v1/chats/:chatId` |
| PATCH | `/api/v1/chats/:chatId` |
| DELETE | `/api/v1/chats/:chatId` |
| GET | `/api/v1/chats/:chatId/messages` |
| POST | `/api/v1/chats/:chatId/messages` |
| GET | `/api/v1/chats/:chatId/interactions/pending` |
| POST | `/api/v1/chats/:chatId/interactions/:interactionId` |
| GET | `/api/v1/screenings` |
| GET | `/api/v1/screenings/chat/:chatId` |
| GET | `/api/v1/screenings/:screeningId` |

## 10. API flow contoh fiktif

Semua request dengan Authorization: Bearer <ACCESS_TOKEN>. JSON body menggunakan Content-Type application/json.

1. POST `/api/v1/cats`

```json
{"name":"Milo","gender":"MALE","weight":4.2,"vaccinationStatus":"COMPLETE"}
```

2. POST `/api/v1/chats`

```json
{"catId":"<CAT_UUID>","title":"Konsultasi Milo"}
```

3. POST `/api/v1/chats/<CHAT_UUID>/messages`

```json
{"message":"Milo muntah dan tidak mau makan"}
```

4. Jika runtime mengembalikan `FORM`, render interaction aktual. GET `/api/v1/chats/<CHAT_UUID>/interactions/pending` untuk restore form. POST `/api/v1/chats/<CHAT_UUID>/interactions/<INTERACTION_ID>` dengan contoh:

```json
{"type":"tool-question","answers":[{"questionId":"vomiting_frequency","value":"repeated"}]}
```

Question ID dan value di atas hanya ilustrasi, wajib menggunakan schema interaction aktual. Jangan kirim continuation dari client. Backend native validation menguji jawaban sebelum resume.

5. GET `/api/v1/screenings/chat/<CHAT_UUID>` untuk progres; GET `/api/v1/chats/<CHAT_UUID>/messages` untuk history teks.

## 11. Acceptance checklist untuk Codex

- [ ] 9 file module baru tersedia, registry berisi 6 module; tidak ada rewrite Phase 1–3 yang tidak diperlukan.
- [ ] Semua 17 endpoint authenticated dan memakai middleware/response pattern existing.
- [ ] User A tidak bisa membaca, rename, update, delete, atau resume data milik user B (404 untuk resource yang tidak dimiliki); userId dari auth, bukan body.
- [ ] Cat create defaults UNKNOWN; PATCH name saja tidak mereset gender/vaccination; null clear field optional; invalid/future birthDate ditolak.
- [ ] Cat dengan Chat tidak dapat dihapus (409); Cat tanpa Chat dapat dihapus.
- [ ] Chat tanpa catId tidak membuat Screening; Chat dengan Cat milik user membuat satu Screening; catId milik user lain ditolak.
- [ ] List pagination konsisten, limit max 50; sort stabil.
- [ ] Rename hanya title; tidak bisa mengubah catId, role, status skrining atau hasil lewat endpoint ini.
- [ ] Chat send/resume menggunakan runtime existing, production -> 503, response non-final tetap bertanda draft sesuai runtime.
- [ ] Pending form hanya aktif dan belum expired; continuation tidak bocor; invalid answer, expired interaction, duplicate claim dan cross-user resume ditolak oleh runtime.
- [ ] History hanya user-facing text, tidak mengekspos reasoning/tool result/continuation/internal state.
- [ ] Delete chat menggunakan shared lock; Anvia Memory scope dibersihkan, Chat dan relasi Screening/Interaction terhapus, Cat tetap ada. Jika ada kegagalan sebagian, laporkan.
- [ ] Screening API read-only, filter catId/status dan pagination, result tidak dipublikasikan sebagai final tanpa validasi.
- [ ] Status lifecycle tidak menimpa WAITING_FOR_USER atau status terminal; draft kembali COLLECTING.
- [ ] Typecheck dan Prisma validate dijalankan bila dependency tersedia; hasil aktual dilaporkan.
- [ ] Manual integration checks (atau test existing repo) dijalankan sejauh tersedia tanpa data nyata atau biaya tak disetujui. Tidak perlu memasang test framework baru pada Phase 4.

## 12. Batas scope dan known limitations

Dari percakapan: belum ada bukti compilation, migration, API integration test, Qdrant/LLM execution berhasil. Handoff ini merangkum desain dan kontrak implementasi; tidak menyatakan repository aktual sudah lengkap.

Keputusan yang dibuat dalam desain: pagination offset, satu Cat per Chat, satu Screening per Chat, native memory tanpa Message table, development-only agent endpoint, history projection 100 pesan terakhir. Konfirmasi hanya jika perubahan arsitektur besar dibutuhkan.

Masih terbuka:

- API Anvia aktual dan kompatibilitas tipe `memory.load`, `memory.clear`, interaction, structured output perlu diperiksa dari dependency terpasang.
- Penghapusan Chat + memory belum atomik; durable cleanup diperlukan nanti. Lock single-process tidak cukup untuk multi-instance dan restart. Interaksi PROCESSING yang tertinggal saat crash butuh recovery.
- History UI belum mencakup form lampau, submitted answers, structured cards; jangan menyamakan conversation memory dengan transcript UI final.
- Working memory provenance, medical input/output guardrails, emergency handling saat form pending, citation validation, screening readiness, dan final result persistence belum selesai. Prompt dan Zod bukan validasi medis.
- Agent-specific rate limiting, error recovery, streaming/SSE, observability lengkap, retrieval/agent evaluation belum fase ini.
- Jangan menghapus production block sampai Phase 5 dan safety/evaluation yang relevan benar-benar selesai dan diverifikasi.

Roadmap berikutnya: Phase 5 Medical Guardrails -> Phase 6 Streaming & Generative UI -> Phase 7 Agent Evaluation -> Phase 8 Frontend Development.

## 13. Format laporan akhir yang diharapkan dari Codex

- Summary implementasi.
- File created/modified (path aktual).
- 17 endpoint dan perubahan kontrak jika ada.
- Verification: perintah, exit status, failure/blocker (jangan klaim test yang tidak dijalankan).
- Known limitations dan rekomendasi patch berikutnya, tanpa mengimplementasikan fase baru secara otomatis.
