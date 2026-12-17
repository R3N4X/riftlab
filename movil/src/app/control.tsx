/**
 * Control del PC: maneja la sala, la búsqueda, la partida encontrada y la selección de campeones de
 * RiftLab de escritorio. La partida en sí se juega en el PC.
 */
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform as OS, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { ChampSelect, Chip, SmallButton } from "../components/champ-select";
import { Button, Card, Loading, SectionTitle } from "../components/ui";
import { QUEUES, ROLE_LABEL, isPlatform } from "../lib/constants";
import { control, ntfyTopic, useControl, type ActionResult } from "../lib/control";
import { REMOTE_POSITIONS, REMOTE_QUEUES, type RemoteCommand, type RemoteView } from "../lib/control-types";
import { getStaticData, type StaticData } from "../lib/ddragon";
import { getAccountByRiotId } from "../lib/riot";
import { colors, radius } from "../lib/theme";

const IN_GAME = new Set(["GameStart", "InProgress", "Reconnect"]);
const AFTER_GAME = new Set(["WaitingForStats", "PreEndOfGame", "EndOfGame"]);
const POSITION_LABEL: Record<string, string> = { ...ROLE_LABEL, FILL: "Cualquiera" };

/** Reloj que avanza solo mientras haga falta. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export default function ControlScreen() {
  const snap = useControl();
  const [data, setData] = useState<StaticData | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<ActionResult | null>(null);

  useEffect(() => control.acquire(), []);
  useEffect(() => {
    getStaticData()
      .then(setData)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!feedback?.ok) return;
    const t = setTimeout(() => setFeedback(null), 3500);
    return () => clearTimeout(t);
  }, [feedback]);

  const view = snap.view;
  const ticking = Boolean(view && (view.phase === "Matchmaking" || view.phase === "ReadyCheck" || view.phase === "ChampSelect"));
  const now = useNow(ticking);
  const elapsed = Math.max(0, now - snap.receivedAt);

  const run = async (cmd: RemoteCommand) => {
    setBusy(true);
    const r = await control.send(cmd);
    setBusy(false);
    // Mostrar un campeón se ve en la pantalla: solo se avisa si falló.
    setFeedback(r.ok && cmd.action === "hover" ? null : r);
  };

  let body: React.ReactNode;
  if (snap.status === "loading") body = <Loading />;
  else if (snap.status === "unpaired") body = <PairCard />;
  else if (snap.status === "rejected")
    body = (
      <>
        <Card>
          <Text style={st.text}>{snap.message ?? "El PC no reconoce este celular."} Vuelve a vincularlo con el código de Ajustes en el PC.</Text>
        </Card>
        <PairCard />
      </>
    );
  else if (snap.status === "connecting" && !view) body = <Loading label="Conectando con tu PC…" />;
  else if (!snap.pc)
    body = (
      <Card style={{ gap: 6 }}>
        <Text style={st.title}>RiftLab no está abierto en el PC</Text>
        <Text style={st.muted}>Ábrelo en el PC y revisa que esté prendido Ajustes → Control desde el celular.</Text>
      </Card>
    );
  else if (!view || !data) body = <Loading label="Esperando al PC…" />;
  else body = <Phase view={view} data={data} elapsed={elapsed} busy={busy} run={run} />;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={OS.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
        {snap.key && <StatusLine snap={snap} />}
        {feedback && (
          <View style={[st.feedback, { borderColor: feedback.ok ? colors.win : colors.loss }]} accessibilityLiveRegion="polite">
            <Text style={st.text}>{feedback.message}</Text>
          </View>
        )}
        {body}
        {snap.key && <Footer pcKey={snap.key} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function StatusLine({ snap }: { snap: ReturnType<typeof useControl> }) {
  const online = snap.status === "online" && snap.pc;
  const label =
    snap.status === "online" ? (snap.pc ? (snap.view?.me ? `PC conectado · ${snap.view.me.gameName}` : "PC conectado") : "Esperando al PC") : snap.status === "rejected" ? "Vinculación rechazada" : "Conectando…";
  return (
    <View style={st.status}>
      <View style={[st.dot, { backgroundColor: online ? colors.win : snap.status === "rejected" ? colors.loss : colors.gold }]} />
      <Text style={st.muted}>{label}</Text>
    </View>
  );
}

/* ---------- Según la fase del cliente ---------- */

function Phase({ view, data, elapsed, busy, run }: { view: RemoteView; data: StaticData; elapsed: number; busy: boolean; run: (c: RemoteCommand) => void }) {
  if (!view.client)
    return (
      <Card style={{ gap: 6 }}>
        <Text style={st.title}>El cliente de League está cerrado</Text>
        <Text style={st.muted}>Ábrelo en el PC para buscar partida desde aquí.</Text>
      </Card>
    );

  switch (view.phase) {
    case "None":
    case "Lobby":
      return <Lobby view={view} busy={busy} run={run} />;
    case "Matchmaking": {
      const s = view.search;
      return (
        <Card style={{ gap: 12, alignItems: "center" }}>
          <Text style={st.title}>Buscando partida</Text>
          <Text style={st.bigClock}>{clock((s?.seconds ?? 0) + elapsed / 1000)}</Text>
          {s && s.estimate > 0 && <Text style={st.muted}>Tiempo estimado {clock(s.estimate)}</Text>}
          <SmallButton label="Cancelar búsqueda" disabled={busy} onPress={() => run({ action: "cancelSearch" })} />
        </Card>
      );
    }
    case "ReadyCheck":
      return <ReadyCheck view={view} elapsed={elapsed} busy={busy} run={run} />;
    case "ChampSelect":
      return view.champSelect ? (
        <ChampSelect
          cs={view.champSelect}
          data={data}
          leftMs={view.champSelect.leftMs === null ? null : Math.max(0, view.champSelect.leftMs - elapsed)}
          busy={busy}
          run={run}
        />
      ) : (
        <Loading label="Leyendo la selección…" />
      );
    default:
      if (IN_GAME.has(view.phase)) return <InGame view={view} />;
      if (AFTER_GAME.has(view.phase))
        return (
          <Card style={{ gap: 10 }}>
            <Text style={st.title}>Partida terminada</Text>
            <SmallButton label="Volver a la sala" disabled={busy || view.phase !== "EndOfGame"} onPress={() => run({ action: "playAgain" })} />
          </Card>
        );
      return (
        <Card>
          <Text style={st.muted}>El cliente está ocupado ({view.phase}).</Text>
        </Card>
      );
  }
}

function Lobby({ view, busy, run }: { view: RemoteView; busy: boolean; run: (c: RemoteCommand) => void }) {
  const lobby = view.phase === "Lobby" ? view.lobby : null;
  const leader = !lobby || lobby.leader;
  const setPositions = (first: string, second: string) => run({ action: "positions", first, second });

  return (
    <View style={{ gap: 12 }}>
      <Card style={{ gap: 10 }}>
        <Text style={st.title}>{lobby ? (QUEUES[lobby.queueId ?? -1] ?? "En la sala") : "Sin sala"}</Text>
        {lobby ? (
          leader ? (
            <>
              <Button label="Buscar partida" disabled={busy || !lobby.canSearch} onPress={() => run({ action: "search" })} />
              {!lobby.canSearch && (
                <Text style={st.muted}>{lobby.positions && (!lobby.first || !lobby.second) ? "Elige tus dos líneas para buscar." : "Todavía no se puede buscar (revisa la sala en el PC)."}</Text>
              )}
            </>
          ) : (
            <Text style={st.muted}>Espera a que el líder de la sala busque partida.</Text>
          )
        ) : (
          <Text style={st.muted}>Elige una cola para abrir la sala.</Text>
        )}
      </Card>

      {lobby?.positions && (
        <>
          <SectionTitle>Tus líneas</SectionTitle>
          <Card style={{ gap: 10 }}>
            {(["first", "second"] as const).map((slot) => (
              <View key={slot} style={{ gap: 6 }}>
                <Text style={st.muted}>{slot === "first" ? "Primera" : "Segunda"}</Text>
                <View style={st.chips}>
                  {REMOTE_POSITIONS.filter((p) => slot === "first" || p !== lobby.first || p === "FILL").map((p) => (
                    <Chip
                      key={p}
                      label={POSITION_LABEL[p]}
                      active={lobby[slot] === p}
                      disabled={busy}
                      onPress={() =>
                        slot === "first"
                          ? setPositions(p, lobby.second && lobby.second !== p ? lobby.second : "FILL")
                          : setPositions(lobby.first ?? "FILL", p)
                      }
                    />
                  ))}
                </View>
              </View>
            ))}
          </Card>
        </>
      )}

      {leader && (
        <>
          <SectionTitle>{lobby ? "Cambiar de cola" : "Colas"}</SectionTitle>
          <View style={st.chips}>
            {REMOTE_QUEUES.map((q) => (
              <Chip key={q} label={QUEUES[q] ?? `Cola ${q}`} active={lobby?.queueId === q} disabled={busy} onPress={() => run({ action: "lobby", queueId: q })} />
            ))}
          </View>
        </>
      )}
    </View>
  );
}

function ReadyCheck({ view, elapsed, busy, run }: { view: RemoteView; elapsed: number; busy: boolean; run: (c: RemoteCommand) => void }) {
  const rc = view.readyCheck;
  const left = rc ? Math.max(0, Math.ceil((rc.leftMs - elapsed) / 1000)) : 0;
  if (rc?.response === "Accepted")
    return (
      <Card style={{ gap: 6, alignItems: "center" }}>
        <Text style={[st.title, { color: colors.win }]}>Partida aceptada</Text>
        <Text style={st.muted}>Esperando al resto de los jugadores…</Text>
      </Card>
    );
  if (rc?.response === "Declined")
    return (
      <Card style={{ alignItems: "center" }}>
        <Text style={[st.title, { color: colors.loss }]}>Rechazaste la partida</Text>
      </Card>
    );
  return (
    <Card style={{ gap: 14, alignItems: "center", borderColor: colors.gold }}>
      <Text style={[st.title, { color: colors.gold }]}>¡Partida encontrada!</Text>
      <Text style={st.bigClock}>{left}</Text>
      {view.autoAccept && <Text style={st.muted}>RiftLab la acepta sola en el PC.</Text>}
      <Pressable
        style={({ pressed }) => [st.accept, (pressed || busy) && { opacity: 0.7 }]}
        disabled={busy}
        onPress={() => run({ action: "accept" })}
        accessibilityRole="button"
      >
        <Text style={st.acceptText}>Aceptar</Text>
      </Pressable>
      <SmallButton label="Rechazar" disabled={busy} onPress={() => run({ action: "decline" })} />
      <Text style={st.muted}>Al terminar la selección vuelve al PC: la partida no se juega desde el celular.</Text>
    </Card>
  );
}

function InGame({ view }: { view: RemoteView }) {
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const me = view.me;
  const open = async () => {
    if (!me?.platform || !isPlatform(me.platform)) return;
    setState("loading");
    try {
      // El puuid del cliente no es el de la API: se busca por Riot ID.
      const account = await getAccountByRiotId(me.platform, me.gameName, me.tagLine);
      setState("idle");
      router.push({ pathname: "/en-vivo/[platform]/[puuid]", params: { platform: me.platform, puuid: account.puuid } });
    } catch {
      setState("error");
    }
  };
  return (
    <Card style={{ gap: 10 }}>
      <Text style={st.title}>Partida en curso</Text>
      <Text style={st.muted}>Se juega en el PC. Desde aquí puedes ver a los jugadores y sus rangos.</Text>
      {me?.platform && <SmallButton label={state === "loading" ? "Abriendo…" : "Ver la partida en vivo"} disabled={state === "loading"} onPress={() => void open()} />}
      {state === "error" && <Text style={st.muted}>No se pudo abrir la partida. Intenta de nuevo en unos segundos.</Text>}
    </Card>
  );
}

/* ---------- Vincular ---------- */

function PairCard() {
  const [text, setText] = useState("");
  const [error, setError] = useState(false);
  const pair = async () => setError(!(await control.pair(text)));
  return (
    <Card style={{ gap: 12 }}>
      <Text style={st.title}>Vincula tu PC</Text>
      <Text style={st.text}>
        En RiftLab del PC, entra a Ajustes → Control desde el celular y prende «Permitir el control desde el celular». Escanea el código QR con la
        cámara del iPhone y toca el aviso para abrirlo aquí.
      </Text>
      <Text style={st.muted}>O pega el código que aparece bajo el QR:</Text>
      <TextInput
        style={st.input}
        value={text}
        onChangeText={(v) => {
          setText(v);
          setError(false);
        }}
        placeholder="XXXX XXXX XXXX XXXX XXXX XXXX XXXX XXXX"
        placeholderTextColor={colors.dim}
        autoCapitalize="characters"
        autoCorrect={false}
        onSubmitEditing={() => void pair()}
      />
      {error && <Text style={[st.muted, { color: colors.loss }]}>El código tiene 32 letras y números. Revisa que esté completo.</Text>}
      <Button label="Vincular" disabled={!text.trim()} onPress={() => void pair()} />
    </Card>
  );
}

function Footer({ pcKey }: { pcKey: string }) {
  const [topic, setTopic] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    void ntfyTopic(pcKey).then(setTopic);
  }, [pcKey]);
  return (
    <View style={{ gap: 10, marginTop: 24 }}>
      <SectionTitle>Avisos</SectionTitle>
      <Text style={st.muted}>
        Para que te avise cuando salga partida o te toque elegir, prende «Avisarme en el celular» en Ajustes del PC, instala ntfy (gratis en la App
        Store) y suscríbete a este tema:
      </Text>
      {topic && (
        <Text style={st.topic} selectable>
          {topic}
        </Text>
      )}
      <Pressable onPress={() => (confirm ? void control.unpair() : setConfirm(true))} style={{ paddingVertical: 8 }} accessibilityRole="button">
        <Text style={{ color: confirm ? colors.loss : colors.dim, fontSize: 14 }}>
          {confirm ? "Toca de nuevo para desvincular este celular" : "Desvincular este celular"}
        </Text>
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  page: { padding: 16, paddingBottom: 48, gap: 12 },
  title: { color: colors.ink, fontSize: 18, fontWeight: "700" },
  text: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  status: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  feedback: { borderWidth: 1, borderRadius: radius.md, padding: 10, backgroundColor: colors.surface },
  bigClock: { color: colors.ink, fontSize: 44, fontWeight: "800", fontVariant: ["tabular-nums"] },
  accept: { backgroundColor: colors.gold, borderRadius: radius.lg, paddingVertical: 18, alignSelf: "stretch", alignItems: "center" },
  acceptText: { color: colors.night, fontSize: 22, fontWeight: "800" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  input: {
    backgroundColor: colors.night,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    color: colors.ink,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  topic: { color: colors.ink, fontSize: 13, fontFamily: OS.OS === "ios" ? "Menlo" : "monospace" },
});
