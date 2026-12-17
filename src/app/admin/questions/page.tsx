"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  FolderPlus,
  ImagePlus,
  Plus,
  Rocket,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { MathText } from "@/components/math/MathText";
import { getDefaultPointsForOrder } from "@/lib/game-engine/rules";
import type { OptionLetter, Question, QuestionSet } from "@/lib/types";

const QUICK_MATH_SNIPPETS = [
  { label: "frac", value: "$\\frac{a}{b}$" },
  { label: "sqrt", value: "$\\sqrt{x}$" },
  { label: "x²", value: "$x^2$" },
  { label: "π", value: "$\\pi$" },
  { label: "%", value: "$\\%$" },
  { label: "×", value: "$\\times$" },
  { label: "θ", value: "$\\theta$" },
  { label: "∑", value: "$\\sum_{i=1}^{n}$" },
];

const OPTIONS: OptionLetter[] = ["A", "B", "C", "D"];

interface QuestionDraft {
  id?: string;
  order_index: number;
  question_text: string;
  image_url: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: OptionLetter;
  elimination_pair: [OptionLetter, OptionLetter];
  points: number;
}

function makeBlankDraft(orderIndex: number): QuestionDraft {
  return {
    order_index: orderIndex,
    question_text: "",
    image_url: "",
    option_a: "",
    option_b: "",
    option_c: "",
    option_d: "",
    correct_option: "A",
    elimination_pair: ["C", "D"],
    points: getDefaultPointsForOrder(orderIndex),
  };
}

export default function AdminQuestionsPage() {
  const router = useRouter();
  const [hostPin, setHostPin] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");

  const [sets, setSets] = useState<QuestionSet[]>([]);
  const [activeSetId, setActiveSetId] = useState<string>("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [newSetTitle, setNewSetTitle] = useState("");
  const [draft, setDraft] = useState<QuestionDraft>(makeBlankDraft(1));
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const saved = sessionStorage.getItem("math_kbc_host_pin");
    if (saved) setHostPin(saved);
  }, []);

  const flash = (text: string) => {
    setMsg(text);
    setTimeout(() => setMsg(null), 3500);
  };

  const loadSets = useCallback(async () => {
    const { data } = await supabase
      .from("question_sets")
      .select("*")
      .order("created_at", { ascending: true });
    const list = (data ?? []) as QuestionSet[];
    setSets(list);
    if (list.length > 0 && !activeSetId) {
      setActiveSetId(list[0].id);
    }
  }, [activeSetId]);

  const loadQuestions = useCallback(async (setId: string) => {
    if (!setId) {
      setQuestions([]);
      return;
    }
    const { data } = await supabase
      .from("questions")
      .select("*")
      .eq("set_id", setId)
      .order("order_index", { ascending: true });
    const list = (data ?? []) as Question[];
    setQuestions(list);
    setDraft(makeBlankDraft(list.length + 1));
  }, []);

  useEffect(() => {
    if (hostPin) loadSets();
  }, [hostPin, loadSets]);

  useEffect(() => {
    if (hostPin && activeSetId) loadQuestions(activeSetId);
  }, [hostPin, activeSetId, loadQuestions]);

  // PIN Auth
  const handlePinLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const expected = process.env.NEXT_PUBLIC_HOST_PIN || "2026";
    if (pinInput.trim() === expected) {
      sessionStorage.setItem("math_kbc_host_pin", pinInput.trim());
      setHostPin(pinInput.trim());
      setPinError("");
    } else {
      setPinError("Incorrect Host PIN.");
    }
  };

  if (!hostPin) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <form
          onSubmit={handlePinLogin}
          className="w-full max-w-sm rounded-2xl bg-kbc-card kbc-gold-border p-6 space-y-4"
        >
          <div className="text-center space-y-1">
            <ShieldCheck className="w-10 h-10 text-amber-400 mx-auto" />
            <h1 className="text-xl font-black text-white">Host Question CMS</h1>
            <p className="text-xs text-slate-400">Enter Host PIN to manage sets &amp; waves</p>
          </div>
          <input
            type="password"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Host PIN"
            suppressHydrationWarning
            className="w-full rounded-xl bg-kbc-navy border border-indigo-500/40 px-4 py-3 text-center text-lg font-mono text-white"
          />
          {pinError && <p className="text-xs text-rose-400 text-center">{pinError}</p>}
          <button
            type="submit"
            suppressHydrationWarning
            className="w-full rounded-xl bg-amber-400 hover:bg-amber-300 text-kbc-navy font-black py-3"
          >
            Unlock CMS
          </button>
        </form>
      </main>
    );
  }

  // Question Set CRUD
  const handleCreateSet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSetTitle.trim()) return;
    setBusy(true);
    const { data, error } = await supabase
      .from("question_sets")
      .insert({ title: newSetTitle.trim(), description: "" })
      .select()
      .single<QuestionSet>();
    setBusy(false);
    if (error) return flash(error.message);
    setNewSetTitle("");
    await loadSets();
    if (data) setActiveSetId(data.id);
    flash("Question Set created!");
  };

  const handleDeleteSet = async () => {
    if (!activeSetId) return;
    if (!confirm("Delete this entire Question Set and all its questions?")) return;
    setBusy(true);
    const { error } = await supabase.from("question_sets").delete().eq("id", activeSetId);
    setBusy(false);
    if (error) return flash(error.message);
    setActiveSetId("");
    await loadSets();
    flash("Question Set deleted.");
  };

  // Image Upload to Supabase Storage `question-images`
  const handleImageUpload = async (file: File) => {
    setUploading(true);
    const ext = file.name.split(".").pop() || "png";
    const filePath = `${activeSetId || "misc"}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 7)}.${ext}`;
    const { error } = await supabase.storage
      .from("question-images")
      .upload(filePath, file, { upsert: true });
    if (error) {
      setUploading(false);
      return flash(`Image upload failed: ${error.message}`);
    }
    const { data } = supabase.storage.from("question-images").getPublicUrl(filePath);
    setDraft((prev) => ({ ...prev, image_url: data.publicUrl }));
    setUploading(false);
    flash("Image uploaded to Supabase Storage!");
  };

  // Correct Option selector auto-prevents selecting correct option in 50-50 pair
  const handleCorrectOptionChange = (newCorrect: OptionLetter) => {
    const wrongChoices = OPTIONS.filter((o) => o !== newCorrect);
    const filteredPair = draft.elimination_pair.filter((o) => o !== newCorrect);
    const p1 = filteredPair[0] ?? wrongChoices[0];
    const p2 = filteredPair[1] ?? wrongChoices.find((o) => o !== p1) ?? wrongChoices[1];
    setDraft((prev) => ({
      ...prev,
      correct_option: newCorrect,
      elimination_pair: [p1, p2],
    }));
  };

  const handleToggleElimOption = (letter: OptionLetter) => {
    if (letter === draft.correct_option) return;
    const exists = draft.elimination_pair.includes(letter);
    if (exists) return; // keep 2 selected; clicking another rotates
    setDraft((prev) => ({
      ...prev,
      elimination_pair: [prev.elimination_pair[1], letter],
    }));
  };

  // Save Question (Create or Update)
  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSetId) return flash("Create or select a Question Set first.");
    if (!draft.question_text.trim()) return flash("Question text is required.");

    setBusy(true);
    const payload = {
      set_id: activeSetId,
      order_index: draft.order_index,
      question_text: draft.question_text.trim(),
      image_url: draft.image_url.trim() || null,
      option_a: draft.option_a.trim(),
      option_b: draft.option_b.trim(),
      option_c: draft.option_c.trim(),
      option_d: draft.option_d.trim(),
      correct_option: draft.correct_option,
      elimination_pair: draft.elimination_pair,
      points: draft.points,
    };

    const { error } = draft.id
      ? await supabase.from("questions").update(payload).eq("id", draft.id)
      : await supabase.from("questions").insert(payload);

    setBusy(false);
    if (error) return flash(error.message);
    flash(draft.id ? "Question updated!" : "Question added!");
    await loadQuestions(activeSetId);
  };

  const handleDeleteQuestion = async (id: string) => {
    setBusy(true);
    await supabase.from("questions").delete().eq("id", id);
    setBusy(false);
    await loadQuestions(activeSetId);
  };

  const handleReorder = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= questions.length) return;
    const q1 = questions[index];
    const q2 = questions[targetIdx];
    setBusy(true);
    await Promise.all([
      supabase
        .from("questions")
        .update({ order_index: q2.order_index, points: getDefaultPointsForOrder(q2.order_index) })
        .eq("id", q1.id),
      supabase
        .from("questions")
        .update({ order_index: q1.order_index, points: getDefaultPointsForOrder(q1.order_index) })
        .eq("id", q2.id),
    ]);
    setBusy(false);
    await loadQuestions(activeSetId);
  };

  // Launch Live Wave Room
  const handleLaunchWave = async () => {
    if (!activeSetId) return;
    if (questions.length === 0) {
      return flash("Add at least 1 question before launching a wave room.");
    }
    setBusy(true);
    try {
      const res = await fetch("/api/game/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_ROOM",
          setId: activeSetId,
          hostPin,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to launch wave");
      router.push(`/host/${data.room.room_code}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : "Launch failed");
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen px-4 sm:px-6 py-6 max-w-7xl mx-auto space-y-6">
      {/* Header & Set Switcher */}
      <header className="rounded-2xl bg-kbc-card/90 kbc-gold-border p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-amber-300">HOST QUESTION &amp; WAVE CMS</h1>
          <p className="text-xs text-slate-300">
            Create isolated question sets (Set A, B, C, D) with live KaTeX preview and launch
            multi-wave rooms.
          </p>
        </div>

        <button
          type="button"
          disabled={busy || !activeSetId || questions.length === 0}
          suppressHydrationWarning
          onClick={handleLaunchWave}
          className="rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-40 text-kbc-navy font-black px-5 py-3 text-sm flex items-center gap-2 shadow-lg shadow-amber-500/20"
        >
          <Rocket className="w-5 h-5" />
          🚀 Launch Live Wave Room
        </button>
      </header>

      {msg && (
        <div className="rounded-xl bg-amber-400/20 border border-amber-400/60 px-4 py-2.5 text-xs font-bold text-amber-200">
          {msg}
        </div>
      )}

      {/* Question Set Bar */}
      <section className="rounded-2xl bg-kbc-card/90 border border-indigo-500/40 p-4 flex flex-wrap items-center gap-3">
        <select
          value={activeSetId}
          onChange={(e) => setActiveSetId(e.target.value)}
          className="rounded-xl bg-kbc-navy border border-indigo-500/40 px-3.5 py-2.5 text-sm font-bold text-white min-w-[240px]"
        >
          {sets.length === 0 && <option value="">No sets yet</option>}
          {sets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>

        {activeSetId && (
          <button
            type="button"
            suppressHydrationWarning
            onClick={handleDeleteSet}
            className="rounded-xl bg-rose-500/15 border border-rose-400/40 text-rose-300 px-3 py-2.5 text-xs font-bold flex items-center gap-1"
          >
            <Trash2 className="w-4 h-4" /> Delete Set
          </button>
        )}

        <form onSubmit={handleCreateSet} className="flex items-center gap-2 ml-auto">
          <input
            type="text"
            value={newSetTitle}
            onChange={(e) => setNewSetTitle(e.target.value)}
            placeholder="New Set Title (e.g. Wave 2 — Set B)"
            suppressHydrationWarning
            className="rounded-xl bg-kbc-navy border border-indigo-500/40 px-3.5 py-2 text-xs text-white w-60"
          />
          <button
            type="submit"
            disabled={busy}
            suppressHydrationWarning
            className="rounded-xl bg-cyan-400 hover:bg-cyan-300 text-kbc-navy font-extrabold text-xs px-3.5 py-2.5 flex items-center gap-1"
          >
            <FolderPlus className="w-4 h-4" /> Create Set
          </button>
        </form>
      </section>

      {/* Main Editor + Live Preview Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Question List (1–8) */}
        <aside className="lg:col-span-4 rounded-2xl bg-kbc-card/90 border border-indigo-500/40 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-black uppercase tracking-wider text-amber-300">
              Questions in Set ({questions.length}/8)
            </h2>
            <button
              type="button"
              suppressHydrationWarning
              onClick={() => setDraft(makeBlankDraft(questions.length + 1))}
              className="text-xs font-bold text-cyan-300 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> New
            </button>
          </div>

          <div className="space-y-2">
            {questions.map((q, idx) => (
              <div
                key={q.id}
                className={`rounded-xl border p-3 space-y-1.5 cursor-pointer transition ${
                  draft.id === q.id
                    ? "bg-amber-400/15 border-amber-400"
                    : "bg-kbc-navy/80 border-indigo-500/30 hover:border-indigo-400"
                }`}
                onClick={() =>
                  setDraft({
                    id: q.id,
                    order_index: q.order_index,
                    question_text: q.question_text,
                    image_url: q.image_url ?? "",
                    option_a: q.option_a,
                    option_b: q.option_b,
                    option_c: q.option_c,
                    option_d: q.option_d,
                    correct_option: q.correct_option,
                    elimination_pair: [
                      q.elimination_pair[0] ?? "C",
                      q.elimination_pair[1] ?? "D",
                    ],
                    points: q.points,
                  })
                }
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-amber-300">
                    Q{q.order_index} • +{q.points} pts • Ans: {q.correct_option}
                  </span>
                  <div
                    className="flex items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      suppressHydrationWarning
                      onClick={() => handleReorder(idx, -1)}
                      className="p-1 text-slate-400 hover:text-white"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      suppressHydrationWarning
                      onClick={() => handleReorder(idx, 1)}
                      className="p-1 text-slate-400 hover:text-white"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      suppressHydrationWarning
                      onClick={() => handleDeleteQuestion(q.id)}
                      className="p-1 text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-200 line-clamp-2">{q.question_text}</p>
              </div>
            ))}
          </div>
        </aside>

        {/* Right: Editor + Side-by-Side KaTeX Preview */}
        <section className="lg:col-span-8 space-y-5">
          <form
            onSubmit={handleSaveQuestion}
            className="rounded-2xl bg-kbc-card/90 border border-indigo-500/40 p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-black uppercase tracking-wider text-amber-300">
                {draft.id ? `Editing Question #${draft.order_index}` : `Add Question #${draft.order_index}`}
              </h2>
              <div className="flex items-center gap-2 text-xs">
                <label className="text-slate-300">Order:</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={draft.order_index}
                  onChange={(e) => {
                    const ord = parseInt(e.target.value, 10) || 1;
                    setDraft((prev) => ({
                      ...prev,
                      order_index: ord,
                      points: getDefaultPointsForOrder(ord),
                    }));
                  }}
                  suppressHydrationWarning
                  className="w-16 rounded-lg bg-kbc-navy border border-indigo-500/40 px-2 py-1 text-center text-white"
                />
                <label className="text-slate-300">Points:</label>
                <input
                  type="number"
                  step={50}
                  value={draft.points}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, points: parseInt(e.target.value, 10) || 50 }))
                  }
                  suppressHydrationWarning
                  className="w-20 rounded-lg bg-kbc-navy border border-indigo-500/40 px-2 py-1 text-center text-amber-300 font-bold"
                />
              </div>
            </div>

            {/* Quick Insert KaTeX Symbols */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400 mr-1">Quick Math:</span>
              {QUICK_MATH_SNIPPETS.map((snip) => (
                <button
                  key={snip.label}
                  type="button"
                  suppressHydrationWarning
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      question_text: `${prev.question_text} ${snip.value}`.trimStart(),
                    }))
                  }
                  className="px-2 py-1 rounded-md bg-kbc-navy border border-indigo-500/40 hover:border-amber-400 text-[11px] font-mono text-amber-200"
                >
                  {snip.label}
                </button>
              ))}
            </div>

            {/* Question Text + Live Preview */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <textarea
                rows={4}
                value={draft.question_text}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, question_text: e.target.value }))
                }
                placeholder="Type question with inline $x^2$ or block $$\frac{a}{b}$$ LaTeX..."
                className="w-full rounded-xl bg-kbc-navy border border-indigo-500/40 p-3 text-xs text-white font-mono"
              />
              <div className="rounded-xl bg-kbc-deep/90 border border-amber-400/30 p-3 text-sm text-white overflow-auto">
                <p className="text-[10px] uppercase tracking-wider text-amber-300 font-bold mb-1">
                  Live KaTeX Preview
                </p>
                <MathText text={draft.question_text || "Preview appears here..."} />
              </div>
            </div>

            {/* Drag-and-Drop Image Upload */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) handleImageUpload(file);
              }}
              className="rounded-xl border border-dashed border-indigo-400/50 bg-kbc-navy/60 p-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <ImagePlus className="w-4 h-4 text-cyan-400" />
                <span>
                  {uploading
                    ? "Uploading to question-images..."
                    : "Drag & drop optional diagram/image or click Browse"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleImageUpload(file);
                  }}
                  className="text-xs text-slate-300 max-w-[200px]"
                />
                {draft.image_url && (
                  <button
                    type="button"
                    suppressHydrationWarning
                    onClick={() => setDraft((prev) => ({ ...prev, image_url: "" }))}
                    className="text-xs text-rose-400 underline"
                  >
                    Remove
                  </button>
                )}
              </div>
              {draft.image_url && (
                <img
                  src={draft.image_url}
                  alt="Preview"
                  className="w-full max-h-36 object-contain rounded-lg border border-slate-700"
                />
              )}
            </div>

            {/* 4 Options with Live Preview */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {OPTIONS.map((letter) => {
                const field = `option_${letter.toLowerCase()}` as
                  | "option_a"
                  | "option_b"
                  | "option_c"
                  | "option_d";
                return (
                  <div key={letter} className="space-y-1">
                    <input
                      type="text"
                      value={draft[field]}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, [field]: e.target.value }))
                      }
                      placeholder={`Option ${letter} (supports $LaTeX$)`}
                      suppressHydrationWarning
                      className="w-full rounded-lg bg-kbc-navy border border-indigo-500/40 px-3 py-2 text-xs text-white"
                    />
                    <div className="rounded-lg bg-kbc-deep/70 px-2.5 py-1 text-xs text-slate-200 min-h-[28px]">
                      <strong className="text-amber-300 mr-1.5">{letter}.</strong>
                      <MathText text={draft[field] || "..."} />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Correct Option & 50-50 Elimination Pair */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-emerald-300">Correct Option</p>
                <div className="flex gap-2">
                  {OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      suppressHydrationWarning
                      onClick={() => handleCorrectOptionChange(opt)}
                      className={`flex-1 py-2 rounded-lg font-black text-xs border ${
                        draft.correct_option === opt
                          ? "bg-emerald-500 text-kbc-navy border-emerald-300"
                          : "bg-kbc-navy border-slate-700 text-slate-300"
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-bold text-amber-300">
                  50-50 Elimination Pair (2 Wrong Options)
                </p>
                <div className="flex gap-2">
                  {OPTIONS.map((opt) => {
                    const isCorrect = opt === draft.correct_option;
                    const isPicked = draft.elimination_pair.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={isCorrect}
                        suppressHydrationWarning
                        onClick={() => handleToggleElimOption(opt)}
                        className={`flex-1 py-2 rounded-lg font-black text-xs border ${
                          isCorrect
                            ? "opacity-25 bg-slate-900 border-slate-800 text-slate-500 cursor-not-allowed"
                            : isPicked
                            ? "bg-amber-400 text-kbc-navy border-amber-300"
                            : "bg-kbc-navy border-slate-700 text-slate-300"
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              suppressHydrationWarning
              className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 text-kbc-navy font-black py-3 text-sm flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4" />
              {draft.id ? "Update Question" : "Save Question to Set"}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
