/**
 * Selección de campeones manejada desde el celular: bloquear, mostrar y fijar campeón, intercambios,
 * hechizos, página de runas, aspecto y banca de ARAM. Cada toque manda una orden al PC.
 */
import { Image } from "expo-image";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { ROLE_LABEL } from "../lib/constants";
import type { RemoteChampSelect, RemoteCommand, RemotePlayer, RemoteSwap } from "../lib/control-types";
import { img, type StaticData } from "../lib/ddragon";
import { colors, radius } from "../lib/theme";
import { Card, ChampIcon, SectionTitle, SpellIcon } from "./ui";

export type Run = (cmd: RemoteCommand) => void;

const PHASE_LABEL: Record<string, string> = {
  PLANNING: "Muestra tu campeón",
  BAN_PICK: "Bloqueos y elecciones",
  FINALIZATION: "Últimos ajustes",
  GAME_STARTING: "Empezando la partida",
};

const SWAP_TEXT = {
  trades: { ask: "Cambiar campeón", received: "quiere cambiar de campeón contigo" },
  swaps: { ask: "Cambiar turno", received: "quiere cambiar el orden de elección contigo" },
  positionSwaps: { ask: "Cambiar línea", received: "quiere cambiar de línea contigo" },
} as const;
const SWAP_ACTION = { trades: "trade", swaps: "swap", positionSwaps: "positionSwap" } as const;
type SwapKind = keyof typeof SWAP_TEXT;

export function ChampSelect({
  cs,
  data,
  leftMs,
  busy,
  run,
}: {
  cs: RemoteChampSelect;
  data: StaticData;
  /** Lo que le queda a la fase, ya descontado lo que pasó desde que llegó el estado. */
  leftMs: number | null;
  busy: boolean;
  run: Run;
}) {
  const me = cs.myTeam.find((p) => p.isMe);
  const action = cs.action;
  const myTurn = Boolean(action?.inProgress);
  const locked = Boolean(me?.locked);

  const who = (cellId: number) => {
    const p = cs.myTeam.find((x) => x.cellId === cellId);
    if (!p) return "Un aliado";
    return p.name?.split("#")[0] || (p.championId ? data.champions[p.championId]?.name : null) || (p.position ? ROLE_LABEL[p.position] : null) || "Un aliado";
  };

  const received = (Object.keys(SWAP_TEXT) as SwapKind[]).flatMap((kind) => cs[kind].filter((sw) => sw.state === "RECEIVED").map((sw) => ({ kind, sw })));

  const title =
    action && myTurn ? (action.type === "ban" ? "¡Te toca bloquear!" : "¡Te toca elegir!") : (PHASE_LABEL[cs.timerPhase ?? ""] ?? "Selección de campeones");

  return (
    <View style={{ gap: 12 }}>
      <Card style={[st.header, myTurn && { borderColor: colors.gold }]}>
        <Text style={[st.headerTitle, myTurn && { color: colors.gold }]}>{title}</Text>
        {leftMs !== null && <Text style={st.clock}>{Math.ceil(leftMs / 1000)}</Text>}
      </Card>

      {received.map(({ kind, sw }) => (
        <Card key={`${kind}-${sw.id}`} style={{ gap: 10 }}>
          <Text style={st.text}>
            <Text style={{ fontWeight: "700" }}>{who(sw.cellId)}</Text> {SWAP_TEXT[kind].received}.
          </Text>
          <View style={st.row}>
            <SmallButton label="Aceptar" strong disabled={busy} onPress={() => run({ action: SWAP_ACTION[kind], id: sw.id, op: "accept" })} />
            <SmallButton label="Rechazar" disabled={busy} onPress={() => run({ action: SWAP_ACTION[kind], id: sw.id, op: "decline" })} />
          </View>
        </Card>
      ))}

      {action && (action.type === "pick" || myTurn) && !locked && (
        <Picker key={`${action.type}`} cs={cs} data={data} busy={busy} run={run} />
      )}

      <SectionTitle>Tu equipo</SectionTitle>
      <Card style={{ gap: 10 }}>
        {cs.myTeam.map((p) => (
          <AllyRow key={p.cellId} p={p} cs={cs} data={data} busy={busy} run={run} />
        ))}
      </Card>

      <SectionTitle>Rivales</SectionTitle>
      <Card style={st.row}>
        {cs.theirTeam.map((p) =>
          p.championId ? (
            <ChampIcon key={p.cellId} data={data} championId={p.championId} size={40} dim={!p.locked} />
          ) : (
            <View key={p.cellId} style={st.emptyIcon} />
          ),
        )}
      </Card>

      {(cs.bans.mine.length > 0 || cs.bans.theirs.length > 0) && (
        <>
          <SectionTitle>Bloqueados</SectionTitle>
          <Card style={{ gap: 8 }}>
            <BanRow label="Tu equipo" ids={cs.bans.mine} data={data} />
            <BanRow label="Rivales" ids={cs.bans.theirs} data={data} />
          </Card>
        </>
      )}

      {cs.bench && (
        <>
          <SectionTitle>Banca</SectionTitle>
          <Card style={{ gap: 10 }}>
            <View style={st.row}>
              {cs.bench.length ? (
                cs.bench.map((id) => (
                  <Pressable key={id} disabled={busy} onPress={() => run({ action: "bench", championId: id })} accessibilityLabel={`Tomar ${data.champions[id]?.name ?? "campeón"} de la banca`}>
                    <ChampIcon data={data} championId={id} size={44} />
                  </Pressable>
                ))
              ) : (
                <Text style={st.muted}>La banca está vacía.</Text>
              )}
            </View>
            {cs.rerolls !== null && (
              <SmallButton label={`Cambiar al azar (${cs.rerolls})`} disabled={busy || cs.rerolls <= 0} onPress={() => run({ action: "reroll" })} />
            )}
          </Card>
        </>
      )}

      <Spells cs={cs} data={data} busy={busy} run={run} />

      {cs.runePages.length > 0 && (
        <>
          <SectionTitle>Página de runas</SectionTitle>
          <View style={st.chips}>
            {cs.runePages.map((page) => (
              <Chip key={page.id} label={page.name} active={page.current} disabled={busy} onPress={() => run({ action: "runePage", id: page.id })} />
            ))}
          </View>
        </>
      )}

      {locked && me && cs.skins.length > 1 && <Skins cs={cs} me={me} data={data} busy={busy} run={run} />}
    </View>
  );
}

/* ---------- Elegir o bloquear ---------- */

function Picker({ cs, data, busy, run }: { cs: RemoteChampSelect; data: StaticData; busy: boolean; run: Run }) {
  const action = cs.action!;
  const ban = action.type === "ban";
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(action.championId || 0);

  const ids = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("es");
    return (ban ? cs.bannable : cs.pickable)
      .filter((id) => data.champions[id])
      .filter((id) => !q || data.champions[id].name.toLocaleLowerCase("es").includes(q))
      .sort((a, b) => data.champions[a].name.localeCompare(data.champions[b].name, "es"));
  }, [ban, cs.bannable, cs.pickable, data, query]);

  const choose = (id: number) => {
    setSelected(id);
    run({ action: "hover", championId: id });
  };
  const name = selected ? data.champions[selected]?.name : null;

  return (
    <Card style={{ gap: 10 }}>
      <Text style={st.text}>
        {ban ? "Toca el campeón que quieres bloquear." : action.inProgress ? "Toca tu campeón y fíjalo." : "Muestra el campeón que quieres: tus aliados lo ven."}
      </Text>
      <TextInput
        style={st.input}
        value={query}
        onChangeText={setQuery}
        placeholder="Buscar campeón"
        placeholderTextColor={colors.dim}
        autoCorrect={false}
        autoCapitalize="none"
      />
      <ScrollView style={st.grid} contentContainerStyle={st.gridInner} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {ids.map((id) => (
          <Pressable key={id} onPress={() => choose(id)} style={[st.gridItem, selected === id && st.gridSelected]} accessibilityLabel={data.champions[id].name}>
            <ChampIcon data={data} championId={id} size={52} />
            <Text style={st.gridName} numberOfLines={1}>
              {data.champions[id].name}
            </Text>
          </Pressable>
        ))}
        {!ids.length && <Text style={st.muted}>Ningún campeón disponible con ese nombre.</Text>}
      </ScrollView>
      {action.inProgress && (
        <Pressable
          style={({ pressed }) => [st.confirm, ban && { backgroundColor: colors.loss }, (pressed || busy || !selected) && { opacity: 0.6 }]}
          disabled={busy || !selected}
          onPress={() => run({ action: "lock", championId: selected })}
          accessibilityRole="button"
        >
          <Text style={st.confirmText}>{selected ? `${ban ? "Bloquear" : "Fijar"} ${name ?? ""}` : ban ? "Elige a quién bloquear" : "Elige un campeón"}</Text>
        </Pressable>
      )}
    </Card>
  );
}

/* ---------- Equipo ---------- */

function AllyRow({ p, cs, data, busy, run }: { p: RemotePlayer; cs: RemoteChampSelect; data: StaticData; busy: boolean; run: Run }) {
  const offers = p.isMe
    ? []
    : (Object.keys(SWAP_TEXT) as SwapKind[])
        .map((kind) => ({ kind, sw: cs[kind].find((x: RemoteSwap) => x.cellId === p.cellId) }))
        .filter((o): o is { kind: SwapKind; sw: RemoteSwap } => Boolean(o.sw && (o.sw.state === "AVAILABLE" || o.sw.state === "SENT")));
  return (
    <View style={{ gap: 6 }}>
      <View style={st.ally}>
        {p.championId ? <ChampIcon data={data} championId={p.championId} size={40} dim={!p.locked} /> : <View style={st.emptyIcon} />}
        <View style={{ flex: 1 }}>
          <Text style={[st.text, p.isMe && { color: colors.gold, fontWeight: "700" }]} numberOfLines={1}>
            {p.isMe ? "Tú" : (p.name?.split("#")[0] ?? "Aliado")}
          </Text>
          <Text style={st.muted} numberOfLines={1}>
            {[p.position ? ROLE_LABEL[p.position] : null, p.championId ? data.champions[p.championId]?.name : null, p.championId && !p.locked ? "sin fijar" : null]
              .filter(Boolean)
              .join(" · ") || "Eligiendo…"}
          </Text>
        </View>
        <View style={{ gap: 2 }}>
          <SpellIcon data={data} spellId={p.spell1Id} size={18} />
          <SpellIcon data={data} spellId={p.spell2Id} size={18} />
        </View>
      </View>
      {offers.length > 0 && (
        <View style={st.chips}>
          {offers.map(({ kind, sw }) =>
            sw.state === "SENT" ? (
              <Chip key={kind} label="Pedido enviado · Cancelar" disabled={busy} onPress={() => run({ action: SWAP_ACTION[kind], id: sw.id, op: "cancel" })} />
            ) : (
              <Chip key={kind} label={SWAP_TEXT[kind].ask} disabled={busy} onPress={() => run({ action: SWAP_ACTION[kind], id: sw.id, op: "request" })} />
            ),
          )}
        </View>
      )}
    </View>
  );
}

function BanRow({ label, ids, data }: { label: string; ids: number[]; data: StaticData }) {
  return (
    <View style={st.ally}>
      <Text style={[st.muted, { width: 72 }]}>{label}</Text>
      <View style={st.row}>
        {ids.length ? ids.map((id) => <ChampIcon key={id} data={data} championId={id} size={30} dim />) : <Text style={st.muted}>—</Text>}
      </View>
    </View>
  );
}

/* ---------- Hechizos ---------- */

function Spells({ cs, data, busy, run }: { cs: RemoteChampSelect; data: StaticData; busy: boolean; run: Run }) {
  const [slot, setSlot] = useState<0 | 1 | null>(null);
  const mode = cs.gameMode ?? "CLASSIC";
  const options = Object.entries(data.spellInfo)
    .filter(([, info]) => info.modes.includes(mode))
    .map(([id, info]) => ({ id: Number(id), name: info.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  if (!options.length) return null;

  const pick = (id: number) => {
    if (slot === null) return;
    const next: [number, number] = [...cs.spells];
    const other = slot === 0 ? 1 : 0;
    // Elegir el que ya está en la otra tecla los intercambia.
    if (next[other] === id) next[other] = next[slot];
    next[slot] = id;
    setSlot(null);
    run({ action: "spells", spell1Id: next[0], spell2Id: next[1] });
  };

  return (
    <>
      <SectionTitle>Hechizos</SectionTitle>
      <Card style={{ gap: 10 }}>
        <View style={st.row}>
          {([0, 1] as const).map((i) => (
            <Pressable
              key={i}
              onPress={() => setSlot(slot === i ? null : i)}
              style={[st.spellSlot, slot === i && { borderColor: colors.gold }]}
              accessibilityLabel={`Cambiar hechizo de la tecla ${i === 0 ? "D" : "F"}`}
            >
              <SpellIcon data={data} spellId={cs.spells[i]} size={40} />
              <Text style={st.muted}>{i === 0 ? "D" : "F"}</Text>
            </Pressable>
          ))}
        </View>
        {slot !== null && (
          <View style={st.chips}>
            {options.map((o) => (
              <Pressable key={o.id} disabled={busy} onPress={() => pick(o.id)} style={st.spellOption} accessibilityLabel={o.name}>
                <SpellIcon data={data} spellId={o.id} size={36} />
                <Text style={st.gridName} numberOfLines={1}>
                  {o.name}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </Card>
    </>
  );
}

/* ---------- Aspectos ---------- */

function Skins({ cs, me, data, busy, run }: { cs: RemoteChampSelect; me: RemotePlayer; data: StaticData; busy: boolean; run: Run }) {
  const champ = data.champions[me.championId];
  if (!champ) return null;
  return (
    <>
      <SectionTitle>Aspecto</SectionTitle>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {cs.skins.map((skin) => {
          const active = skin.id === cs.skinId || (!cs.skinId && skin.id % 1000 === 0);
          return (
            <Pressable key={skin.id} disabled={busy} onPress={() => run({ action: "skin", id: skin.id })} style={{ width: 84, gap: 4 }} accessibilityLabel={skin.name}>
              <Image
                source={img.loading(champ.id, skin.id % 1000)}
                style={[st.skin, active && { borderColor: colors.gold, borderWidth: 2 }]}
                contentFit="cover"
                transition={150}
              />
              <Text style={[st.gridName, active && { color: colors.gold }]} numberOfLines={2}>
                {skin.id % 1000 === 0 ? "Clásico" : skin.name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </>
  );
}

/* ---------- Piezas ---------- */

export function Chip({ label, active, disabled, onPress }: { label: string; active?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [st.chip, active && st.chipActive, (pressed || disabled) && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text style={[st.chipText, active && { color: colors.night }]}>{label}</Text>
    </Pressable>
  );
}

export function SmallButton({ label, strong, disabled, onPress }: { label: string; strong?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [st.small, strong && { backgroundColor: colors.gold, borderColor: colors.gold }, (pressed || disabled) && { opacity: 0.6 }]}
      accessibilityRole="button"
    >
      <Text style={[st.smallText, strong && { color: colors.night }]}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerTitle: { color: colors.ink, fontSize: 18, fontWeight: "700", flex: 1 },
  clock: { color: colors.ink, fontSize: 28, fontWeight: "700", fontVariant: ["tabular-nums"] },
  text: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  muted: { color: colors.muted, fontSize: 13 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  input: {
    backgroundColor: colors.night,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    color: colors.ink,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  grid: { maxHeight: 330 },
  gridInner: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  gridItem: { width: 64, alignItems: "center", gap: 3, padding: 3, borderRadius: radius.sm, borderWidth: 2, borderColor: "transparent" },
  gridSelected: { borderColor: colors.gold, backgroundColor: colors.raised },
  gridName: { color: colors.muted, fontSize: 11, textAlign: "center" },
  confirm: { backgroundColor: colors.gold, borderRadius: radius.md, paddingVertical: 14, alignItems: "center" },
  confirmText: { color: colors.night, fontSize: 17, fontWeight: "800" },
  ally: { flexDirection: "row", alignItems: "center", gap: 10 },
  emptyIcon: { width: 40, height: 40, borderRadius: radius.sm, backgroundColor: colors.raised },
  spellSlot: { alignItems: "center", gap: 4, padding: 6, borderRadius: radius.md, borderWidth: 2, borderColor: colors.line },
  spellOption: { width: 70, alignItems: "center", gap: 3 },
  skin: { width: 84, height: 153, borderRadius: radius.sm, backgroundColor: colors.raised },
  chip: { borderColor: colors.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: colors.surface },
  chipActive: { backgroundColor: colors.gold, borderColor: colors.gold },
  chipText: { color: colors.ink, fontSize: 13, fontWeight: "600" },
  small: { borderColor: colors.line, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 9 },
  smallText: { color: colors.ink, fontSize: 14, fontWeight: "600" },
});
