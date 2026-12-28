import { createFileRoute, redirect } from "@tanstack/react-router";

import { TableNotFound } from "~/components/room/table-not-found.tsx";
import { RoundTable } from "~/components/table/round-table.tsx";
import { Standings } from "~/components/table/standings.tsx";
import { QrCode } from "~/components/ui/qr-code.tsx";
import { useTableUrl } from "~/hooks/use-browser-value.ts";
import { useRoomConnection } from "~/hooks/use-room.ts";
import { useWakeLock } from "~/hooks/use-wake-lock.ts";
import { formatBlinds } from "~/lib/format.ts";
import { getRoom } from "~/server/functions.ts";
import { normalizeCode } from "~/shared/code.ts";
import type { Snapshot } from "~/shared/protocol.ts";

export const Route = createFileRoute("/t/$code/display")({
  beforeLoad: ({ params }) => {
    const code = normalizeCode(params.code);
    if (code !== params.code && code) {
      throw redirect({ to: "/t/$code/display", params: { code } });
    }
  },
  loader: ({ params }) => getRoom({ data: params.code }),
  gcTime: 0,
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.table.config.name ?? "Table not found"} | Chip` }],
  }),
  component: DisplayPage,
});

function DisplayPage() {
  const initial = Route.useLoaderData();
  const { code } = Route.useParams();
  if (!initial) return <TableNotFound />;
  return <Display code={code} initial={initial} key={code} />;
}

function Display({ code, initial }: { code: string; initial: Snapshot }) {
  const { table, gone } = useRoomConnection(code, initial);
  const url = useTableUrl(code);
  useWakeLock();

  if (gone) return <TableNotFound />;
  if (table.ended) {
    return (
      <main className="mx-auto min-h-dvh w-full max-w-3xl bg-ground px-6 py-6">
        <h1 className="display text-5xl">Final chips</h1>
        <p className="mt-2 mb-3 text-xl text-dim">{table.config.name}</p>
        <Standings large table={table} />
      </main>
    );
  }
  return (
    <main className="flex h-dvh flex-col gap-4 p-6 bg-ground">
      <header className="flex items-start justify-between gap-6">
        <div>
          <h1 className="text-4xl display">{table.config.name}</h1>
          <p className="mt-1 text-xl text-dim">Blinds {formatBlinds(table.config)}</p>
        </div>
        <div className="flex items-center gap-4">
          <p className="text-right text-xl text-dim">
            Join with
            <span className="block text-3xl tracking-[0.12em] text-fg display">{code}</span>
          </p>
          {url && <QrCode className="size-24 p-2!" url={url} />}
        </div>
      </header>
      <div className="min-h-0 flex-1">
        <RoundTable table={table} />
      </div>
    </main>
  );
}
