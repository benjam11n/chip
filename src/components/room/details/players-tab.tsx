import { Button } from "~/components/ui/button.tsx";
import { Field, inputClass } from "~/components/ui/field.tsx";
import { MAX_NAME_LENGTH, MAX_PLAYERS, seated } from "~/engine/table.ts";
import { useRoom } from "~/hooks/use-room.ts";
import { textField } from "~/lib/form.ts";

import { PlayerRow } from "./player-row.tsx";

export function PlayersTab() {
  const { table, isHost, connected, seatGuest } = useRoom();
  const players = seated(table);
  return (
    <div>
      <ul>
        {players.map((p) => (
          <PlayerRow key={p.id} player={p} />
        ))}
      </ul>
      {isHost && (
        <form
          className="mt-4 flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const name = textField(new FormData(form), "name");
            const taken = players.some((p) => p.name.toLowerCase() === name.toLowerCase());
            seatGuest(name);
            if (connected && name && !taken && players.length < MAX_PLAYERS) form.reset();
          }}
        >
          <div className="min-w-0 flex-1">
            <Field label="Add someone without a phone">
              <input
                autoComplete="off"
                className={inputClass}
                maxLength={MAX_NAME_LENGTH}
                name="name"
                placeholder="Name"
                required
              />
            </Field>
          </div>
          <Button className="h-12" type="submit">
            Add
          </Button>
        </form>
      )}
      {isHost && (
        <p className="mt-4 text-sm text-pretty text-dim">
          Seats run clockwise. Keep this list in the order people are sitting.
        </p>
      )}
    </div>
  );
}
