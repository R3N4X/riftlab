import { router, Stack, useLocalSearchParams } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ChampIcon, ErrorBox, ItemIcon, Loading, SpellIcon } from "../../../components/ui";
import { isPlatform, modeName, type Platform } from "../../../lib/constants";
import { getStaticData, type StaticData } from "../../../lib/ddragon";
import { compact, duration, timeAgo } from "../../../lib/format";
import { getMatch, type MatchParticipant } from "../../../lib/riot";
import { colors, radius } from "../../../lib/theme";
import { useAsync } from "../../../lib/use-async";

const ROLE_ORDER = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

export default function MatchDetail() {
  const params = useLocalSearchParams<{ platform: string; matchId: string; puuid?: string }>();
  const platform: Platform = isPlatform(params.platform) ? params.platform : "la2";
  const state = useAsync(
    () => Promise.all([getMatch(platform, params.matchId), getStaticData()]),
    [platform, params.matchId],
  );

  if (state.loading && !state.data) return <Loading />;
  if (state.error || !state.data) return <ErrorBox message={state.error ?? ""} onRetry={state.reload} />;

  const [match, data] = state.data;
  const { info } = match;
  const arena = info.gameMode === "CHERRY";
  const minutes = info.gameDuration / 60;
  const maxDamage = Math.max(...info.participants.map((p) => p.totalDamageDealtToChampions), 1);
  const ended = info.gameEndTimestamp ?? info.gameCreation + info.gameDuration * 1000;

  // Arena: por pareja y lugar. Resto: por equipo y línea.
  const groups: { key: string; title: string; win: boolean; players: MatchParticipant[] }[] = arena
    ? Object.values(
        info.participants.reduce<Record<number, MatchParticipant[]>>((acc, p) => {
          (acc[p.playerSubteamId ?? 0] ??= []).push(p);
          return acc;
        }, {}),
      )
        .map((players) => ({
          key: String(players[0].playerSubteamId),
          title: `${players[0].placement ?? "?"}.º lugar`,
          win: (players[0].placement ?? 9) <= 4,
          players,
          place: players[0].placement ?? 9,
        }))
        .sort((a, b) => a.place - b.place)
    : info.teams.map((t) => ({
        key: String(t.teamId),
        title: `${t.teamId === 100 ? "Equipo azul" : "Equipo rojo"} · ${t.win ? "Victoria" : "Derrota"}`,
        win: t.win,
        players: info.participants
          .filter((p) => p.teamId === t.teamId)
          .sort((a, b) => ROLE_ORDER.indexOf(a.teamPosition) - ROLE_ORDER.indexOf(b.teamPosition)),
      }));

  return (
    <ScrollView contentContainerStyle={st.page}>
      <Stack.Screen options={{ title: modeName(info.queueId, info.gameMode) }} />
      <Text style={st.meta}>
        {duration(info.gameDuration)} · {timeAgo(ended)}
      </Text>
      {groups.map((g) => (
        <View key={g.key} style={st.team}>
          <Text style={[st.teamTitle, { color: g.win ? colors.win : colors.loss }]}>{g.title}</Text>
          {g.players.map((p) => (
            <PlayerRow
              key={p.puuid}
              p={p}
              data={data}
              minutes={minutes}
              maxDamage={maxDamage}
              highlight={p.puuid === params.puuid}
              onPress={() =>
                router.push({
                  pathname: "/jugador/[platform]/[riotId]",
                  params: { platform, riotId: `${p.riotIdGameName}#${p.riotIdTagline}` },
                })
              }
            />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

function PlayerRow({
  p,
  data,
  minutes,
  maxDamage,
  highlight,
  onPress,
}: {
  p: MatchParticipant;
  data: StaticData;
  minutes: number;
  maxDamage: number;
  highlight: boolean;
  onPress: () => void;
}) {
  const cs = p.totalMinionsKilled + p.neutralMinionsKilled;
  const items = [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6];
  // Los jugadores en modo streamer no traen Riot ID: no se puede abrir su perfil.
  const named = Boolean(p.riotIdGameName && p.riotIdTagline);
  return (
    <Pressable
      onPress={named ? onPress : undefined}
      style={({ pressed }) => [st.player, highlight && st.me, pressed && named && { opacity: 0.7 }]}
    >
      <View style={st.line}>
        <ChampIcon data={data} championId={p.championId} size={38} />
        <View style={{ gap: 2 }}>
          <SpellIcon data={data} spellId={p.summoner1Id} size={17} />
          <SpellIcon data={data} spellId={p.summoner2Id} size={17} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={st.pname} numberOfLines={1}>
            {named ? p.riotIdGameName : "Jugador oculto"}
          </Text>
          <Text style={st.psub}>
            {p.kills}/{p.deaths}/{p.assists} · {cs} CS ({(cs / Math.max(minutes, 1)).toFixed(1)})
          </Text>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={st.dmg}>{compact(p.totalDamageDealtToChampions)}</Text>
          <View style={st.bar}>
            <View style={[st.barFill, { width: `${(p.totalDamageDealtToChampions / maxDamage) * 100}%` }]} />
          </View>
        </View>
      </View>
      <View style={st.items}>
        {items.map((id, i) => (
          <ItemIcon key={i} data={data} itemId={id} size={20} />
        ))}
        <Text style={st.gold}>{compact(p.goldEarned)} de oro</Text>
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40, gap: 14 },
  meta: { color: colors.muted, fontSize: 13 },
  team: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: "hidden" },
  teamTitle: { fontWeight: "700", fontSize: 14, padding: 12, paddingBottom: 6 },
  player: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 6,
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  me: { backgroundColor: colors.raised },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  pname: { color: colors.ink, fontSize: 14, fontWeight: "600" },
  psub: { color: colors.muted, fontSize: 12 },
  dmg: { color: colors.ink, fontSize: 12 },
  bar: { width: 64, height: 4, backgroundColor: colors.raised, borderRadius: 2, marginTop: 3 },
  barFill: { height: 4, backgroundColor: colors.loss, borderRadius: 2 },
  items: { flexDirection: "row", alignItems: "center", gap: 3 },
  gold: { color: colors.gold, fontSize: 11, marginLeft: 6 },
});
