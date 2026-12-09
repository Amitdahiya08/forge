import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CourseDetail, type Health, type PortCheck, type Settings } from "../api.ts";
import { ErrorState, Loading } from "../components/ui.tsx";
import { LevelChoice } from "../components/Beginner.tsx";

export function SettingsPage() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  const health = useQuery({ queryKey: ["health"], queryFn: () => api<Health>("/health") });
  const [workspace, setWorkspace] = useState("");
  const [name, setName] = useState("");
  useEffect(() => {
    if (settings.data) {
      setWorkspace(settings.data.workspace_path);
      setName(settings.data.learner_name ?? "");
    }
  }, [settings.data]);
  const course = useQuery({
    queryKey: ["course", settings.data?.current_course],
    queryFn: () => api<CourseDetail>(`/courses/${settings.data!.current_course}`),
    enabled: !!settings.data,
  });
  const init = useMutation({
    mutationFn: () => api<{ path: string; track: string; lines: string[] }>("/init", { method: "POST", body: {} }),
    onSuccess: () => qc.invalidateQueries(),
  });
  const save = useMutation({
    mutationFn: (patch: Partial<Settings>) => api<Settings>("/settings", { method: "PUT", body: patch }),
    onSuccess: (s) => {
      qc.setQueryData(["settings"], s);
      qc.invalidateQueries({ queryKey: ["health"] });
    },
  });

  if (settings.isLoading) return <Loading what="Loading settings" />;
  if (settings.error) return <ErrorState error={settings.error} retry={() => settings.refetch()} />;
  const s = settings.data!;
  const field = "rounded border border-stone-300 bg-transparent px-2 py-1 dark:border-stone-700";

  return (
    <div className="max-w-2xl space-y-10">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <section className="space-y-4">
        <h2 className="font-semibold">You</h2>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ learner_name: name.trim() || null });
          }}
        >
          <label htmlFor="learner-name" className="w-full text-sm text-stone-600 dark:text-stone-400">
            Your name, used to greet you in chapters and notes (stays on this machine; leave empty for none)
          </label>
          <input id="learner-name" maxLength={60} className={`${field} min-w-0 flex-1 text-sm`} value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={save.isPending || name.trim() === (s.learner_name ?? "")} className="rounded bg-stone-900 px-3 py-1 text-sm text-white disabled:opacity-40 dark:bg-stone-100 dark:text-stone-900">
            Save
          </button>
        </form>
        <fieldset className="space-y-2">
          <legend className="text-sm text-stone-600 dark:text-stone-400">
            How much backend experience you have. Beginners see a short primer open at the top of each chapter and a start guide; everyone else can expand it.
          </legend>
          <LevelChoice value={s.learner_level} disabled={save.isPending} onChange={(l) => save.mutate({ learner_level: l, level_prompt_dismissed: true })} name="settings-level" />
        </fieldset>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Language</h2>
        <p className="text-sm text-stone-600 dark:text-stone-400">
          The lessons and stage tests are the same in every language; code examples, hints, cards and your starter repo follow this choice.
        </p>
        <div className="space-y-2">
          {course.data?.tracks.map((t) => (
            <label key={t.id} className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${s.track === t.id ? "border-stone-900 dark:border-stone-200" : "border-stone-200 dark:border-stone-800"}`}>
              <input type="radio" name="track" checked={s.track === t.id} disabled={!t.hasStarter || save.isPending} onChange={() => save.mutate({ track: t.id })} className="mt-1" />
              <span>
                <span className="font-medium">{t.name}</span>
                <span className="block text-xs text-stone-500">Needs {t.toolchain}{t.hasStarter ? "" : " · starter not ready yet"}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="text-xs text-stone-500">
          Switching language does not convert your code. Your workspace stays as it is; to build in the new language, point the workspace below at a new empty folder and press Create workspace. Stage progress is kept.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="font-semibold">Workspace</h2>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ workspace_path: workspace.trim() });
          }}
        >
          <label htmlFor="ws" className="w-full text-sm text-stone-600 dark:text-stone-400">
            Path to your Slot repository (where forge.yml lives)
          </label>
          <input id="ws" className={`${field} min-w-0 flex-1 font-mono text-sm`} value={workspace} onChange={(e) => setWorkspace(e.target.value)} />
          <button disabled={save.isPending || workspace.trim() === s.workspace_path} className="rounded bg-stone-900 px-3 py-1 text-sm text-white disabled:opacity-40 dark:bg-stone-100 dark:text-stone-900">
            Save
          </button>
        </form>
        <p className="text-sm text-stone-500">Current course: <span className="font-mono">{s.current_course}</span></p>
        {health.data?.checks.some((c) => c.name === "workspace" && !c.ok && /does not exist/.test(c.detail)) && (
          <div className="rounded-lg border border-stone-300 p-3 text-sm dark:border-stone-700">
            <p>
              No workspace at that path yet. Create it from the {course.data?.tracks.find((t) => t.id === s.track)?.name ?? s.track} starter:
            </p>
            <button type="button" onClick={() => init.mutate()} disabled={init.isPending} className="mt-2 rounded bg-stone-900 px-3 py-1 text-white disabled:opacity-50 dark:bg-stone-100 dark:text-stone-900">
              {init.isPending ? "Creating…" : "Create workspace"}
            </button>
          </div>
        )}
        {init.data && <p className="text-sm text-emerald-700 dark:text-emerald-400">Created {init.data.path} ({init.data.track}). Open it in your editor; the stage briefs say what to build.</p>}
        {init.error && <ErrorState error={init.error} />}
      </section>

      <ServicePort current={s.service_port} onSave={(port) => save.mutate({ service_port: port })} saving={save.isPending} />

      <section className="space-y-4">
        <h2 className="font-semibold">Reading</h2>
        <div className="flex flex-wrap gap-6 text-sm">
          <label className="flex items-center gap-2">
            Theme
            <select className={field} value={s.theme} onChange={(e) => save.mutate({ theme: e.target.value as Settings["theme"] })}>
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            Text size
            <select className={field} value={s.reading_font_size} onChange={(e) => save.mutate({ reading_font_size: e.target.value as Settings["reading_font_size"] })}>
              <option value="sm">Small</option>
              <option value="md">Medium</option>
              <option value="lg">Large</option>
            </select>
          </label>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">Tutor</h2>
        <p className="text-sm text-stone-500">
          Model <span className="font-mono">{s.tutor_model}</span>, monthly spend cap ${s.monthly_spend_cap_usd}. The tutor arrives in milestone M2; these are not used yet.
        </p>
      </section>

      {save.error && <ErrorState error={save.error} />}

      <section className="space-y-3">
        <div className="flex items-center gap-3">
          <h2 className="font-semibold">System health</h2>
          <button type="button" onClick={() => health.refetch()} className="text-xs underline">
            Re-check
          </button>
        </div>
        {health.isLoading && <Loading what="Checking" />}
        {health.error && <ErrorState error={health.error} />}
        <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 text-sm dark:divide-stone-800 dark:border-stone-800">
          {health.data?.checks.map((c) => (
            <li key={c.name} className="p-3">
              <div className="flex items-center gap-2">
                <span className={c.ok ? "text-emerald-600" : c.optional ? "text-stone-400" : "text-amber-600"}>{c.ok ? "●" : "○"}</span>
                <span className="font-medium capitalize">{c.name.replace("_", " ")}</span>
                {c.optional && !c.ok && <span className="text-xs text-stone-500">(not needed yet)</span>}
              </div>
              <p className="mt-1 text-stone-600 dark:text-stone-400">{c.detail}</p>
              {!c.ok && c.fix && <p className="mt-1 text-stone-800 dark:text-stone-200">Fix: {c.fix}</p>}
            </li>
          ))}
        </ul>
        {health.data && health.data.content_warnings.length > 0 && (
          <details className="text-xs text-stone-500">
            <summary>Content warnings ({health.data.content_warnings.length})</summary>
            <ul className="mt-1 list-disc pl-5">
              {health.data.content_warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </div>
  );
}

function ServicePort({ current, onSave, saving }: { current: number | null; onSave: (p: number | null) => void; saving: boolean }) {
  const [value, setValue] = useState(current ? String(current) : "");
  useEffect(() => setValue(current ? String(current) : ""), [current]);
  const port = Number(value);
  const valid = value === "" || (Number.isInteger(port) && port >= 1024 && port <= 65535);
  const check = useQuery({
    queryKey: ["port-check", value],
    queryFn: () => api<PortCheck>(`/ports/check?port=${port}`),
    enabled: value !== "" && valid,
  });
  const field = "rounded border border-stone-300 bg-transparent px-2 py-1 dark:border-stone-700";
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Service port</h2>
      <p className="text-sm text-stone-600 dark:text-stone-400">
        The port Forge starts your Slot service on during tests. Leave it empty to use <code>port</code> from your <code>forge.yml</code>. Forge passes it to your
        service as the <code>PORT</code> environment variable, so your service must read <code>PORT</code> (the starter does).
      </p>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onSave(value === "" ? null : port);
        }}
      >
        <label htmlFor="svc-port" className="sr-only">
          Service port
        </label>
        <input
          id="svc-port"
          inputMode="numeric"
          placeholder="from forge.yml"
          className={`${field} w-36 font-mono text-sm`}
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/[^0-9]/g, ""))}
        />
        <button
          disabled={saving || !valid || (value === "" ? current === null : port === current)}
          className="rounded bg-stone-900 px-3 py-1 text-sm text-white disabled:opacity-40 dark:bg-stone-100 dark:text-stone-900"
        >
          Save
        </button>
        {current !== null && (
          <button type="button" onClick={() => onSave(null)} className="text-sm underline">
            Use forge.yml
          </button>
        )}
      </form>
      <div className="text-sm" aria-live="polite">
        {!valid && <p className="text-red-600">Enter a whole number from 1024 to 65535.</p>}
        {valid && value !== "" && check.data && !check.data.in_use && <p className="text-emerald-700 dark:text-emerald-400">Port {port} is free.</p>}
        {valid && value !== "" && check.data?.in_use && (
          <p className="text-amber-700 dark:text-amber-400">
            Port {port} is {check.data.reserved_by_forge ? "used by Forge itself" : "already in use by another process"}.
            {check.data.suggestion && (
              <>
                {" "}
                <button type="button" className="underline" onClick={() => setValue(String(check.data!.suggestion))}>
                  Use {check.data.suggestion}
                </button>{" "}
                (free).
              </>
            )}
          </p>
        )}
      </div>
      <p className="text-xs text-stone-500">
        In a terminal, <code>forge test --port 8091</code> overrides it for one run.
      </p>
    </section>
  );
}
