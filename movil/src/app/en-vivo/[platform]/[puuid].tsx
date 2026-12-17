import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { ChampIcon, ErrorBox, Loading, SpellIcon } from "../../../components/ui";
import { isPlatform, modeName, rankLabel, type Platform } from "../../../lib/constants";
import { getStaticData } from "../../../lib/ddragon";
import { duration } from "../../../lib/format";
import { getActiveGame, getLeagueEntries, inBatches, type LeagueEntry } from "../../../lib/riot";
import { colors, radius } from "../../../lib/theme";
import { useAsync } from "../../../lib/use-async";

async function loadLive(platform: Platform, puuid: string) {
  const [game, data] = await Promise.all([getActiveGame(platform, puuid), getStaticData()]);
  if (!game) return { game: null, data, ranks: new Map<string, LeagueEntry | undefined>() };
  const entries = await inBatches(game.participants, 5, (p) => getLeagueEntries(platform, p.puuid));
  const ranks = new Map(
    game.participants.map((p, i) => [p.puuid, entries[i]?.find((e) => e.queueType === "RANKED_SOLO_5x5")]),
  );
  return { game, data, ranks };
}

export default function LiveGame() {
  const params = useLocalSearchParams<{ platform: string; puuid: string }>();
  const platform: Platform = isPlatform(params.platform) ? params.platform : "la2";
  const state = useAsync(() => loadLive(platform, params.puuid), [platform, params.puuid]);

  // Reloj de la partida, que avanza solo.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  if (state.loading && !state.data) return <Loading label="Buscando la partida…" />;
  if (state.error || !state.data) return <ErrorBox message={state.error ?? ""} onRetry={state.reload} />;
  const { game, data, ranks } = state.data;
  if (!game) return <ErrorBox message="El jugador ya no está en partida." onRetry={state.reload} />;

  const elapsed = game.gameStartTime > 0 ? (now - game.gameStartTime) / 1000 : game.gameLength;
  const teams = [100, 200]
    .map((teamId) => ({ teamId, players: game.participants.filter((p) => p.teamId === teamId) }))
    .filter((t) => t.players.length > 0);
  // Arena no separa los equipos mientras se juega: van todos en uno.
  const single = teams.length === 1;

  return (
    <ScrollView
      contentContainerStyle={st.page}
      refreshControl={<RefreshControl refreshing={state.loading} onRefresh={state.reload} tintColor={colors.gold} />}
    >
      <Stack.Screen options={{ title: modeName(game.gameQueueConfigId, game.gameMode) }} />
      <Text style={st.meta}>Lleva {duration(Math.max(0, elapsed))} de partida</Text>
      {teams.map((t) => (
        <View key={t.teamId} style={st.team}>
          <Text style={[st.teamTitle, { color: single ? colors.ink : t.teamId === 100 ? colors.hex : colors.loss }]}>
            {single ? `${t.players.length} jugadores` : t.teamId === 100 ? "Equipo azul" : "Equipo rojo"}
          </Text>
          {t.players.map((p) => {
            const rank = ranks.get(p.puuid);
            const hash = p.riotId?.lastIndexOf("#") ?? -1;
            const name = p.riotId && hash > 0 ? p.riotId.slice(0, hash) : "Jugador oculto";
            return (
              <Pressable
                key={p.puuid}
                disabled={!p.riotId}
                onPress={() =>
                  p.riotId && router.push({ pathname: "/jugador/[platform]/[riotId]", params: { platform, riotId: p.riotId } })
                }
                style={({ pressed }) => [st.player, p.puuid === params.puuid && st.me, pressed && { opacity: 0.7 }]}
              >
                <ChampIcon data={data} championId={p.championId} size={40} />
                <View style={{ gap: 2 }}>
                  <SpellIcon data={data} spellId={p.spell1Id} />
                  <SpellIcon data={data} spellId={p.spell2Id} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.pname} numberOfLines={1}>
                    {name}
                  </Text>
                  <Text style={st.psub}>{data.champions[p.championId]?.name ?? ""}</Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={st.rank}>{rank ? rankLabel(rank.tier, rank.rank) : "Sin clasificar"}</Text>
                  {rank ? (
                    <Text style={st.psub}>
                      {rank.leaguePoints} LP · {rank.wins}V {rank.losses}D
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40, gap: 14 },
  meta: { color: colors.muted, fontSize: 13 },
  team: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: "hidden" },
  teamTitle: { fontWeight: "700", fontSize: 14, padding: 12, paddingBottom: 6 },
  player: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  me: { backgroundColor: colors.raised },
  pname: { color: colors.ink, fontSize: 14, fontWeight: "600" },
  psub: { color: colors.muted, fontSize: 12 },
  rank: { color: colors.gold, fontSize: 13, fontWeight: "600" },
});
