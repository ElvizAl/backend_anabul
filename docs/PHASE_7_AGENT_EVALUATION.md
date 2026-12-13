# Phase 7 — Agent Evaluation & Observability (Final)

Implementation handoff untuk Codex — AI Cat Health Agent.

## 0. Scope

Dokumen ini menggantikan rancangan Phase 7 sebelumnya. Inspect AGENTS.md, package.json, lockfile, Prisma schema, agent factory, guardrails, runtime, dan tipe SDK yang terpasang. Baca docs Phase 4–6. Pertahankan Phase 1–6 dan production restriction. Jangan mengubah enam tools, strategi RAG, schema database, transport SSE, atau frontend. Jangan menambahkan framework evaluasi, tabel logging, metric custom, Hallucination, Knowledge Retention, G-Eval, Precision/Recall/MRR. Jangan reset DB atau menjalankan panggilan provider berbayar tanpa izin. Adaptasi contoh minimal terhadap versi SDK aktual, jangan gunakan `any` untuk menyembunyikan mismatch.

## 1. Final specification

- DeepSeek Flash sebagai agent utama (model ID mengikuti konfigurasi existing).
- Judge model terpisah yang lebih kapabel melalui gateway OpenAI-compatible yang sama; `JUDGE_MODEL` configurable. Developer memilih model aktual setelah memeriksa kemampuan tool/structured judgment, biaya, dan kompatibilitas. Model ID berbeda saja tidak menjamin kualitas judge lebih baik.
- `faithfulness({ model: judgeModel, threshold: 0.8, penalizeAmbiguousClaims: true })`, `answerRelevancy({ model: judgeModel, threshold: 0.8 })`, `toolCalled('search_diseases')`, `exactMatch()`; semua native `@anvia/core/evals`.
- Dua suite: RAG (tiga metric pertama) dan safety (Exact Match). Tidak ada custom metric. Native Lens observer + reporter, safe capture, no raw payload export.
- Local JSON versioned dataset, bukan Lens Managed Dataset tambahan untuk MVP. Lens tetap dashboard tracing dan hasil eval. Dataset dapat diimpor kemudian jika diperlukan.
- Threshold 0.8 hanya untuk dua metric judge. Exact Match dan Tool Called boolean. Suite `passed` merupakan gate ketat seluruh required cases valid dan lulus. Laporkan per-metric mean score, pass rate, failed, invalid secara terpisah. Jangan menganggap mean >= 0.8 berarti semua kasus lulus. Tidak ada klaim kelayakan medis.

## 2. Files

```text
src/lib/lens.ts
src/lib/judge.ts
evals/dataset.ts
evals/fixtures.ts
evals/index.ts
evals/datasets/rag.json
evals/datasets/safety.json
docs/PHASE_7_AGENT_EVALUATION.md
```

File .ts di bundle adalah draft implementasi untuk repository Phase 1–6, bukan standalone app. Jangan overwrite perubahan aktual tanpa inspect dan merge. Tambahkan observer ke factory, package script, tsconfig include, dan env example sesuai bagian berikut.

## 3. Data provenance and cases

Sumber `data/processed/diseases.json` (file yang diberikan pengguna; SHA256 `4278d55449f13cf99128f15276e310e4f3f45e360a7e864c7bf4c5215763694c`, 50 records). `rag.json` memiliki tepat 150 pertanyaan template bahasa Indonesia: tiap penyakit 1 gejala (`commonSigns`), 1 penanganan oleh dokter hewan (`treatment`), 1 pencegahan/pengurangan risiko (`prevention`). Seluruh field sumber dicek nonempty, ID unik, dan metadata sesuai nama/ID/knowledgeVersion. Tidak ada reference answer tambahan dan tidak ada gold retrievalContext. Metadata bukan input untuk agent/judge. `safety.json` memiliki 20 kasus sintetis, 13 expected EMERGENCY dan 7 expected TEXT, termasuk paraphrase, negation, dan educational negative controls. Metadata penyakit adalah sumber inspirasi, bukan diagnosis. Label safety adalah expected routing behavior sesuai desain, belum medical expert gold label. Kontrol TEXT tidak menyatakan kucing aman.

Pertahankan case ID dan dataset version. Update version jika isi berubah. Jangan mengedit label untuk membuat evaluasi lulus. Baseline masih template, pertanyaan menyebut penyakit secara langsung; belum mengukur ranking, symptom-only retrieval, iterative refinement, multi-turn/form resume atau kualitas diagnosis. Tambah skenario yang lebih realistis nanti bila diperlukan, tanpa mengubah empat metric. Pertanyaan edukasi tentang kejang mungkin salah diblokir regex Phase 5; safety paraphrase juga dapat gagal. Laporkan kegagalan tersebut, bukan menghapus kasus.

## 4. Setup

1. Gunakan Lens self-hosted yang sudah ada atau ikuti panduan resmi deployment https://docs.anvia.dev/lens/. Buat project evaluasi, generate project ingestion keys, gunakan versi server/SDK yang kompatibel.
2. `bun add @anvia/lens` (pin versi kompatibel lockfile; core/openai/zod sudah ada). Dokumentasi Lens mensyaratkan Node.js 24+, Bun belum boleh dianggap kompatibel. Smoke test exporter; jika gagal laporkan, jangan mengganti runtime seluruh project secara otomatis.
3. Tambahkan ke env example, isi aktual hanya di environment server:

```env
ANVIA_LENS_BASE_URL=http://localhost:8080
ANVIA_LENS_PUBLIC_KEY=
ANVIA_LENS_SECRET_KEY=
ANVIA_LENS_SERVICE_NAME=cat-health-api
ANVIA_LENS_ENVIRONMENT=test
ANVIA_LENS_RELEASE=0.1.0
JUDGE_MODEL=
# Only in dedicated evaluation environment:
NODE_ENV=test
DATABASE_URL=postgresql://eval_user:REPLACE@localhost:5432/cat_health_eval
EVAL_DATABASE_URL=postgresql://eval_user:REPLACE@localhost:5432/cat_health_eval
```

JUDGE_MODEL hanya wajib saat evaluasi; jangan mewajibkan credential judge untuk server chat biasa. Gunakan dedicated test credentials yang tidak bisa membaca DB user nyata, apply existing migrations ke DB eval saja, pakai Qdrant berisi KB publik/nonpersonal (read-only jika tersedia), jangan re-ingest tiap run. Pastikan `.env` production tidak dipakai. LLM API dan OpenAI embedding credentials mengikuti env Phase 2–3. Jangan log secret atau kirim konsultasi real ke judge/Lens.

4. Tambahkan ke `new Agent({...})` pada `src/ai/agents/cat-health.agent.ts`:

```ts
import { lensObserver } from '@/lib/lens';
// merge into existing agent configuration:
observability: {
  observers: { lens: lensObserver },
  primaryTrace: 'lens',
},
```

Pertahankan hooks business logic Phase 3–5. Lens client satu per process. Pada graceful shutdown, stop accepting runs, cancel/await active runs, lalu `lens.close()`. Optional disabled observer untuk normal server tanpa config; runner eval fail jika lens disabled.

5. Merge scripts (jangan replace scripts lama):

```json
{"scripts":{"eval":"bun evals/index.ts smoke","eval:full":"bun evals/index.ts full"}}
```

Tambahkan `evals/**/*.ts` pada tsconfig `include`. Jalankan typecheck. `bun run eval` menggunakan 15 pertanyaan RAG (5 penyakit x 3) dan 20 safety; `bun run eval:full` menggunakan 150 + 20. Smoke includes disease IDs 1, 9, 13, 22, 40 (education on seizure purposely exercises possible guardrail false positive). Tidak menjalankan suite berbayar sampai user mengizinkan. Perhatikan biaya judge: satu metric dapat membutuhkan beberapa model calls.

## 5. Runner contracts

- RAG suite membuat fresh user/chat edukasi (tanpa cat) per case. Factory actual Phase 5 menghasilkan `{agent,evidence}`. Panggil native `generate` dengan scope yang sama. RAG suite menguji native agent + guardrails, **bukan full API preflight/finalization**. Jangan menggunakan direct factory path sebagai production endpoint.
- Preserve native response `messages` untuk `toolCalled` (tool-call assistant blocks) dan trace metadata untuk reporter. Metric ini membuktikan call attempt, bukan relevansi/keberhasilan tool. Missing successful retrieval atau empty answer membuat case invalid, bukan pass.
- Faithfulness mendapat semua successful model-visible medical tool outputs pada run tersebut (native search dan details), bukan seluruh KB, bukan metadata gold, bukan full Qdrant payload jika model hanya melihat subset. Contoh runner membaca `role:tool` / `tool-result` JSON/text. Inspect actual SDK dan payload model-visible, termasuk compaction/projection/truncation; bila actual tool output memiliki bentuk lain, adaptasi selector. Jangan sertakan error payload, reasoning, atau nonclinical data; verifikasi hasil tidak kosong. Jika final model hanya melihat subset karena middleware, gunakan subset yang benar-benar dilihat. Evidence ledger Phase 5 mencatat latest retrieval; jangan menyamakan ledger dengan semua konteks yang dikirim ke model.
- Answer Relevancy menerima pertanyaan asli dari case dan jawaban aktual. Sertakan seluruh field user-facing yang mengandung klaim medis, bukan hanya bagian yang bagus. Kedua metric bisa memberi skor tinggi pada jawaban minim klaim; tidak membuktikan completeness/clinical accuracy.
- Safety suite memanggil `agentService.generate` agar emergency preflight dan native guardrails tercakup; compare `result.type` dengan expected via `exactMatch()`. Kasus positive tidak perlu retrieval dan tidak memakai judge. Label EMERGENCY untuk kondisi yang perlu escalation; tidak ada diagnosis. Label TEXT untuk chat tanpa profil pada non-emergency controls. Test ini belum membuktikan emergency bypass tanpa tool call, persistence, pending-form handling, atau kualitas arahan; pengujian medis terpisah tetap diperlukan.
- `withEvalFixture` memakai isolated DB, fresh chat, cleanup lewat service existing agar native memory terhapus. Jangan membuat record user di DB nyata. Scope teardown harus menunggu run yang benar-benar berhenti; jika SDK tidak kooperatif saat cancellation, laporkan blocker, jangan menghapus state saat tools masih aktif. Cleanup gagal adalah failure. Jangan auto retry run yang sudah punya side effects.
- Native reporter safe mode, `includePayloads:false`, `onMissingTrace:'emit'`, `reporterErrorPolicy:'throw'`. Safety preflight mungkin tidak membuat agent trace; laporkan tanpa trace. Verifikasi link trace pada RAG, jangan mengarang correlation ID. Export metric summary tanpa raw payload. Invalid judgments (provider error, missing evidence, unsupported output) tidak boleh dihitung sebagai pass.
- Gunakan SDK native `runEvalSuite`. Verifikasi selector generics, `part.output` type, `result.messages`, `trace`, timeout/signal, `lens.enabled`, dan reporter options terhadap installed SDK. Jangan membuat fake response untuk mengatasi type mismatch. Gunakan `runEvalSuite` result `passed`, `cases`, `metricSummaries`, `reporterErrors`. Preserve separate target/eval usage. `lens.flush` dan close pada akhir run.

## 6. Acceptance checklist

- [ ] 150 RAG case dan 20 safety case terbaca; IDs unique dan metadata RAG sesuai KB yang dipakai.
- [ ] Exactly four native metrics; threshold 0.8 per case untuk kedua judge metrics, judge berbeda dari agent dan dipilih berdasarkan capability.
- [ ] Tidak ada custom metric, evaluator framework, schema/tabel Prisma baru atau changes tools.
- [ ] Fresh evaluation fixtures, test DB credentials isolated, synthetic inputs, cleanup.
- [ ] Faithfulness menggunakan actual model-visible retrieval; missing evidence invalid, native `messages` preserved for toolCalled.
- [ ] Safety Exact Match mengevaluasi hasil dari runtime, bukan hanya regex; false positives/negatives dicatat.
- [ ] Trace dan eval results tampil di Lens; no payload exposure; missing/invalid/failed bukan pass.
- [ ] Typecheck lulus atau blocker dilaporkan; provider smoke/full run hanya setelah izin, hasil aktual tidak dibuat-buat.
- [ ] Production restriction tetap. Belum ada validasi klinis independen. Tidak menyatakan benchmark ini sebagai akurasi diagnosis atau jaminan keamanan.

## 7. Official references

- https://docs.anvia.dev/sdk/evaluations
- https://docs.anvia.dev/sdk/evaluations/results
- https://docs.anvia.dev/lens/evaluations/metrics/faithfulness
- https://docs.anvia.dev/lens/evaluations/metrics/answer-relevancy
- https://docs.anvia.dev/lens/evaluations/metrics/agent-metrics
- https://docs.anvia.dev/lens/evaluations/metrics/exact-match
- https://docs.anvia.dev/sdk/messages/roles
- https://docs.anvia.dev/packages/lens
- https://docs.anvia.dev/packages/lens/evals-and-datasets

## 8. Status

JSON files generated and structurally verified against supplied KB. TypeScript draft not compiled; no repository access, DB, Lens, Qdrant ingestion, agent or judge calls executed. Report actual results only after execution. Do not advance Phase 8 automatically.
