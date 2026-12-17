import { Image } from "expo-image";
import { Link, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { MatchRow } from "../../../components/match-row";
import { Button, Card, ChampIcon, ErrorBox, Loading, SectionTitle } from "../../../components/ui";
import { isPlatform, modeName, rankLabel, type Platform } from "../../../lib/constants";
import { getStaticData, img, type StaticData } from "../../../lib/ddragon";
import { compact, percent } from "../../../lib/format";
import { addRecent } from "../../../lib/recent";
import {
  errorMessage,
  getAccountByRiotId,
  getActiveGame,
  getLeagueEntries,
  getMatch,
  getMatchIds,
  getSummonerByPuuid,
  getTopMasteries,
  inBatches,
  parseRiotId,
  type Match,
} from "../../../lib/riot";
import { colors, radius } from "../../../lib/theme";
import { useAsync } from "../../../lib/use-async";

const PAGE = 10;

async function loadProfile(platform: Platform, riotId: string) {
  const id = parseRiotId(riotId);
  if (!id) throw new Error("Riot ID inválido");
  const [account, data] = await Promise.all([getAccountByRiotId(platform, id.gameName, id.tagLine), getStaticData()]);
  const [summoner, leagues, masteries, live, ids] = await Promise.all([
    getSummonerByPuuid(platform, account.puuid),
    getLeagueEntries(platform, account.puuid).catch(() => []),
    getTopMasteries(platform, account.puuid, 5).catch(() => []),
    getActiveGame(platform, account.puuid).catch(() => null),
    getMatchIds(platform, account.puuid, 0, PAGE),
  ]);
  const matches = (await inBatches(ids, 5, (m) => getMatch(platform, m))).filter((m): m is Match => m !== null);
  addRecent({ platform, gameName: account.gameName, tagLine: account.tagLine, profileIconId: summoner.profileIconId });
  return { account, data, summoner, leagues, masteries, live, matches, more: ids.length === PAGE };
}

export default function Profile() {
  const params = useLocalSearchParams<{ platform: string; riotId: string }>();
  const platform: Platform = isPlatform(params.platform) ? params.platform : "la2";
  const state = useAsync(() => loadProfile(platform, params.riotId), [platform, params.riotId]);

  // Partidas que se van agregando con "Cargar más".
  const [extra, setExtra] = useState<Match[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  useEffect(() => {
    setExtra([]);
    setMoreError(null);
    setHasMore(state.data?.more ?? false);
  }, [state.data]);

  if (state.loading && !state.data) return <Loading label="Buscando al jugador…" />;
  if (state.error || !state.data) {
    const notFound = state.error === "No encontrado";
    return (
      <ErrorBox
        message={notFound ? "No existe un jugador con ese Riot ID en este servidor. Revisa el nombre y el tag." : (state.error ?? "")}
        onRetry={notFound ? undefined : state.reload}
      />
    );
  }

  const { account, data, summoner, leagues, masteries, live } = state.data;
  const matches = [...state.data.matches, ...extra];
  const solo = leagues.find((l) => l.queueType === "RANKED_SOLO_5x5");
  const flex = leagues.find((l) => l.queueType === "RANKED_FLEX_SR");

  const loadMore = async () => {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const ids = await getMatchIds(platform, account.puuid, matches.length, PAGE);
      const got = (await inBatches(ids, 5, (m) => getMatch(platform, m))).filter((m): m is Match => m !== null);
      setExtra((e) => [...e, ...got]);
      setHasMore(ids.length === PAGE);
    } catch (e) {
      setMoreError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={st.page}
      refreshControl={<RefreshControl refreshing={state.loading} onRefresh={state.reload} tintColor={colors.gold} />}
    >
      <Stack.Screen options={{ title: account.gameName }} />
      <View style={st.header}>
        <Image source={img.profileIcon(data.version, summoner.profileIconId)} style={st.icon} />
        <View style={{ flex: 1 }}>
          <Text style={st.name} numberOfLines={1}>
            {account.gameName}
            <Text style={st.tag}> #{account.tagLine}</Text>
          </Text>
          <Text style={st.level}>Nivel {summoner.summonerLevel}</Text>
        </View>
      </View>

      {live ? (
        <Link href={{ pathname: "/en-vivo/[platform]/[puuid]", params: { platform, puuid: account.puuid } }} asChild>
          <Pressable style={({ pressed }) => [st.live, pressed && { opacity: 0.7 }]}>
            <View style={st.liveDot} />
            <Text style={st.liveText}>En partida: {modeName(live.gameQueueConfigId, live.gameMode)}</Text>
            {(() => {
              const me = live.participants.find((p) => p.puuid === account.puuid);
              return me ? <ChampIcon data={data} championId={me.championId} size={28} /> : null;
            })()}
          </Pressable>
        </Link>
      ) : null}

      <View style={st.ranks}>
        <RankCard title="Solo/Dúo" entry={solo} />
        <RankCard title="Flexible" entry={flex} />
      </View>

      {masteries.length > 0 ? (
        <>
          <SectionTitle>Campeones con más maestría</SectionTitle>
          <Card style={st.masteries}>
            {masteries.map((m) => (
              <View key={m.championId} style={st.mastery}>
                <ChampIcon data={data} championId={m.championId} size={48} />
                <Text style={st.masteryName} numberOfLines={1}>
                  {data.champions[m.championId]?.name ?? "?"}
                </Text>
                <Text style={st.masteryPts}>{compact(m.championPoints)}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle>Últimas partidas</SectionTitle>
      {matches.length === 0 ? <Text style={st.empty}>No hay partidas recientes.</Text> : null}
      <View style={{ gap: 8 }}>
        {matches.map((m) => (
          <MatchRow key={m.metadata.matchId} match={m} puuid={account.puuid} platform={platform} data={data} />
        ))}
      </View>
      {moreError ? <Text style={st.moreError}>{moreError}</Text> : null}
      {hasMore ? (
        <View style={{ marginTop: 12 }}>
          <Button label={loadingMore ? "Cargando…" : "Cargar más partidas"} onPress={loadMore} disabled={loadingMore} />
        </View>
      ) : null}
    </ScrollView>
  );
}

function RankCard({ title, entry }: { title: string; entry?: { tier: string; rank: string; leaguePoints: number; wins: number; losses: number } }) {
  return (
    <Card style={st.rankCard}>
      <Text style={st.rankTitle}>{title}</Text>
      {entry ? (
        <>
          {/* La imagen de Riot es de 1280×720 con el emblema chico al centro: se recorta. */}
          <View style={st.emblemBox}>
            <Image source={img.rankEmblem(entry.tier)} style={st.emblem} />
          </View>
          <Text style={st.rankName}>{rankLabel(entry.tier, entry.rank)}</Text>
          <Text style={st.rankSub}>{entry.leaguePoints} LP</Text>
          <Text style={st.rankSub}>
            {entry.wins}V {entry.losses}D ·{" "}
            <Text style={{ color: percent(entry.wins, entry.wins + entry.losses) >= 50 ? colors.win : colors.loss }}>
              {percent(entry.wins, entry.wins + entry.losses)}%
            </Text>
          </Text>
        </>
      ) : (
        <Text style={[st.rankSub, { marginTop: 8 }]}>Sin clasificar</Text>
      )}
    </Card>
  );
}

const st = StyleSheet.create({
  page: { padding: 16, paddingBottom: 40 },
  header: { flexDirection: "row", alignItems: "center", gap: 14 },
  icon: { width: 64, height: 64, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.gold },
  name: { color: colors.ink, fontSize: 22, fontWeight: "700" },
  tag: { color: colors.dim, fontWeight: "400" },
  level: { color: colors.muted, fontSize: 14, marginTop: 2 },
  live: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 14,
    padding: 12,
    borderRadius: radius.md,
    backgroundColor: colors.raised,
    borderColor: colors.win,
    borderWidth: 1,
  },
  liveDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.win },
  liveText: { color: colors.ink, fontWeight: "600", flex: 1 },
  ranks: { flexDirection: "row", gap: 10, marginTop: 14 },
  rankCard: { flex: 1, alignItems: "center" },
  rankTitle: { color: colors.muted, fontSize: 13, fontWeight: "600", alignSelf: "flex-start" },
  emblemBox: { width: 96, height: 80, overflow: "hidden", marginVertical: 4 },
  emblem: { position: "absolute", width: 361, height: 203, left: -133, top: -56 },
  rankName: { color: colors.ink, fontSize: 17, fontWeight: "700" },
  rankSub: { color: colors.muted, fontSize: 13, marginTop: 2 },
  masteries: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 10 },
  mastery: { alignItems: "center", width: 58 },
  masteryName: { color: colors.ink, fontSize: 11, marginTop: 4 },
  masteryPts: { color: colors.gold, fontSize: 11 },
  empty: { color: colors.muted },
  moreError: { color: colors.loss, marginTop: 10, textAlign: "center" },
});
