"use client";

import * as React from "react";
import Link from "next/link";
import { Pencil, Trash2 } from "lucide-react";

import { useConfirmDelete } from "@/components/fit/use-confirm-delete";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  deleteAnalysis,
  listAnalyses,
  restoreAnalysis,
  updateAnalysis,
  type LaunchData,
  type SavedAnalysis,
} from "@/lib/db";
import { formatByUnit } from "@/lib/format";
import {
  LAUNCH_FIELDS,
  parseTyped,
  smashFactor,
  swingTrends,
  viewLabel,
  type Trend,
} from "@/lib/sports/golf/history";

/*
 * "Your swings": the saved results, newest first, with a trend per number and
 * the details the golfer types in. Typed numbers are never scored.
 */

const ALL = "all";

const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

export function SwingHistory() {
  const [rows, setRows] = React.useState<SavedAnalysis[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [filter, setFilter] = React.useState(ALL);
  const [editingId, setEditingId] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    listAnalyses("golf").then(
      (list) => {
        if (active) setRows(list);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const { confirm, dialog } = useConfirmDelete<SavedAnalysis>({
    noun: "swing",
    getName: (r) => `the swing from ${when(r.createdAt)}`,
    remove: async (r) => {
      await deleteAnalysis(r.id);
      setRows((prev) => prev && prev.filter((x) => x.id !== r.id));
    },
    restore: async (r) => {
      await restoreAnalysis(r);
      setRows(
        (prev) =>
          prev && [...prev, r].sort((a, b) => b.createdAt - a.createdAt),
      );
    },
  });

  if (failed) {
    return (
      <StateBlock
        title="We couldn't open your saved swings"
        body="Something went wrong reading local storage. Nothing was deleted."
      >
        <Button
          onClick={() => {
            setFailed(false);
            setReloadKey((k) => k + 1);
          }}
        >
          Try again
        </Button>
      </StateBlock>
    );
  }

  if (rows === null) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        Loading your swings
      </p>
    );
  }

  // The dialog and Undo must survive deleting the last swing.
  if (rows.length === 0) {
    return (
      <>
        <StateBlock
          title="No saved swings yet"
          body="Analyze a swing video and its numbers are saved here, on this device only."
        >
          <Button asChild>
            <Link href="/golf/video">Analyze a swing</Link>
          </Button>
        </StateBlock>
        {dialog}
      </>
    );
  }

  const views = [...new Set(rows.map((r) => r.variant))].sort();
  const view = views.includes(filter) ? filter : ALL;
  const shown = view === ALL ? rows : rows.filter((r) => r.variant === view);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-ink">Your swings</h1>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          Saved on this device only. Numbers from different camera views are
          kept apart, so compare like with like.
        </p>
      </div>

      {views.length > 1 ? (
        <ToggleGroup
          type="single"
          aria-label="Filter by camera view"
          value={view}
          onValueChange={(v) => setFilter(v || ALL)}
          className="flex-wrap self-start rounded-lg"
        >
          {[ALL, ...views].map((v) => (
            <ToggleGroupItem key={v} value={v} className="min-h-11">
              {v === ALL ? "All views" : viewLabel(v)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}

      {swingTrends(shown).map(({ variant, trends }) => (
        <section key={variant} className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-ink">
            Trends, {viewLabel(variant).toLowerCase()}
          </h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {trends.map((t) => (
              <li
                key={t.key}
                className="flex flex-col gap-1 rounded-md border border-line bg-surface p-3"
              >
                <span className="text-xs text-ink-muted">{t.label}</span>
                <span className="measurement text-sm font-medium text-ink">
                  {t.format(t.values[t.values.length - 1]!)}
                </span>
                <Sparkline trend={t} />
              </li>
            ))}
          </ul>
        </section>
      ))}

      <ul className="flex flex-col gap-4">
        {shown.map((row) => (
          <SwingCard
            key={row.id}
            row={row}
            editing={editingId === row.id}
            onToggle={() =>
              setEditingId((id) => (id === row.id ? null : row.id))
            }
            onSaved={(updated) => {
              setRows(
                (prev) =>
                  prev && prev.map((r) => (r.id === updated.id ? updated : r)),
              );
              setEditingId(null);
            }}
            onDelete={() => confirm(row)}
          />
        ))}
      </ul>

      {dialog}
    </div>
  );
}

/** A line of the values in order, with the same story told in words. */
function Sparkline({ trend }: { trend: Trend }) {
  const { label, values, format } = trend;
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const points = values
    .map((v, i) => {
      const x = 2 + (i * 92) / (values.length - 1);
      const y = span === 0 ? 12 : 22 - ((v - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      viewBox="0 0 96 24"
      className="h-6 w-full max-w-24 text-accent"
      role="img"
      aria-label={`${label} over ${values.length} swings: from ${format(values[0]!)} to ${format(values[values.length - 1]!)}`}
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SwingCard({
  row,
  editing,
  onToggle,
  onSaved,
  onDelete,
}: {
  row: SavedAnalysis;
  editing: boolean;
  onToggle: () => void;
  onSaved: (row: SavedAnalysis) => void;
  onDelete: () => void;
}) {
  const date = when(row.createdAt);
  const smash = smashFactor(row.launch);
  const typed = LAUNCH_FIELDS.flatMap((f) => {
    const value = row.launch?.[f.key];
    return value === undefined
      ? []
      : [{ label: f.label, text: `${value} ${f.unit}` }];
  });
  if (smash !== null) {
    typed.push({ label: "Smash factor", text: smash.toFixed(2) });
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="font-medium text-ink">{date}</h2>
          <p className="text-sm text-ink-muted">{viewLabel(row.variant)}</p>
          {row.rough ? (
            <p className="self-start rounded-full bg-warn/15 px-2 py-0.5 text-xs font-medium text-ink">
              Rough read
            </p>
          ) : null}
        </div>
        <p className="text-sm text-ink-muted">
          Score{" "}
          <span className="measurement text-2xl font-semibold text-ink">
            {row.overall === null ? "n/a" : row.overall.toFixed(1)}
          </span>
        </p>
      </div>

      <Numbers
        items={row.metrics.map((m) => ({
          label: m.label,
          text: formatByUnit(m.value, m.target.unit),
        }))}
      />

      {row.club ? <p className="text-sm text-ink">Club: {row.club}</p> : null}
      {row.note ? (
        <p className="text-sm break-words text-ink">Note: {row.note}</p>
      ) : null}
      {typed.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-ink-muted">
            Typed in by you, not measured by the app.
          </p>
          <Numbers items={typed} />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button
          variant="outline"
          className="min-h-11"
          aria-expanded={editing}
          aria-label={`Edit details for swing from ${date}`}
          onClick={onToggle}
        >
          <Pencil />
          Edit details
        </Button>
        <Button
          variant="ghost"
          className="min-h-11"
          aria-label={`Delete swing from ${date}`}
          onClick={onDelete}
        >
          <Trash2 />
          Delete
        </Button>
      </div>

      {editing ? (
        <DetailsForm row={row} onSaved={onSaved} onCancel={onToggle} />
      ) : null}
    </li>
  );
}

function Numbers({
  items,
}: {
  items: ReadonlyArray<{ label: string; text: string }>;
}) {
  if (items.length === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
      {items.map((i) => (
        <div key={i.label} className="flex flex-col">
          <dt className="text-xs text-ink-muted">{i.label}</dt>
          <dd className="measurement text-sm text-ink">{i.text}</dd>
        </div>
      ))}
    </dl>
  );
}

function DetailsForm({
  row,
  onSaved,
  onCancel,
}: {
  row: SavedAnalysis;
  onSaved: (row: SavedAnalysis) => void;
  onCancel: () => void;
}) {
  const id = React.useId();
  const [club, setClub] = React.useState(row.club ?? "");
  const [note, setNote] = React.useState(row.note ?? "");
  const [texts, setTexts] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(
      LAUNCH_FIELDS.map((f) => [f.key, row.launch?.[f.key]?.toString() ?? ""]),
    ),
  );
  const [checked, setChecked] = React.useState(false);
  const [saveFailed, setSaveFailed] = React.useState(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setChecked(true);
    setSaveFailed(false);
    const launch: LaunchData = {};
    for (const f of LAUNCH_FIELDS) {
      const value = parseTyped(texts[f.key]!);
      if (value === null) {
        const field = form.elements.namedItem(f.key);
        if (field instanceof HTMLElement) field.focus();
        return;
      }
      if (value !== undefined) launch[f.key] = value;
    }
    try {
      const updated = await updateAnalysis(row.id, {
        club: club.trim() || undefined,
        note: note.trim() || undefined,
        launch: Object.keys(launch).length ? launch : undefined,
      });
      if (updated) onSaved(updated);
      else setSaveFailed(true);
    } catch {
      setSaveFailed(true);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-3 border-t border-line pt-3"
    >
      <p className="text-sm text-ink-muted">
        Add what you know. Launch monitor numbers are typed in by you, not
        measured by the app, and are never scored.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm text-ink">
          Club
          <Input
            value={club}
            maxLength={40}
            onChange={(e) => setClub(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-ink">
          Note
          <Input
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {LAUNCH_FIELDS.map((f) => {
          const bad = checked && parseTyped(texts[f.key]!) === null;
          const errorId = `${id}-${f.key}`;
          return (
            <div key={f.key} className="flex flex-col gap-1">
              <label className="flex flex-col gap-1 text-sm text-ink">
                {f.label} ({f.unit})
                <Input
                  name={f.key}
                  // The decimal keypad on iOS has no minus sign.
                  inputMode={f.signed ? "text" : "decimal"}
                  autoComplete="off"
                  value={texts[f.key]}
                  aria-invalid={bad}
                  aria-describedby={bad ? errorId : undefined}
                  onChange={(e) =>
                    setTexts((t) => ({ ...t, [f.key]: e.target.value }))
                  }
                />
              </label>
              {bad ? (
                <p id={errorId} role="alert" className="text-sm text-danger">
                  Enter a number, or leave it empty.
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      {saveFailed ? (
        <p role="alert" className="text-sm text-danger">
          That did not save. Your typing is still here, so try again.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" className="min-h-11">
          Save details
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

function StateBlock({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-12 text-center">
      <h1 className="text-2xl font-semibold text-ink">{title}</h1>
      <p className="text-ink-muted">{body}</p>
      {children}
    </div>
  );
}
