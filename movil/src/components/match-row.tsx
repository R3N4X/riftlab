import { Link } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { modeName, type Platform } from "../lib/constants";
import type { StaticData } from "../lib/ddragon";
import { duration, kda, timeAgo } from "../lib/format";
import type { Match } from "../lib/riot";
import { colors, radius } from "../lib/theme";
import { ChampIcon, ItemIcon, SpellIcon } from "./ui";

/** Una partida en el historial del jugador, vista desde ese jugador. */
export function MatchRow({ match, puuid, platform, data }: { match: Match; puuid: string; platform: Platform; data: StaticData }) {
  const me = match.info.participants.find((p) => p.puuid === puuid);
  if (!me) return null;
  const remake = me.gameEndedInEarlySurrender;
  const arena = match.info.gameMode === "CHERRY";
  const result = remake ? "Nueva partida" : arena && me.placement ? `${me.placement}.º lugar` : me.win ? "Victoria" : "Derrota";
  const accent = remake ? colors.dim : me.win ? colors.win : colors.loss;
  const cs = me.totalMinionsKilled + me.neutralMinionsKilled;
  const minutes = match.info.gameDuration / 60;
  const items = [me.item0, me.item1, me.item2, me.item3, me.item4, me.item5, me.item6];
  const ended = match.info.gameEndTimestamp ?? match.info.gameCreation + match.info.gameDuration * 1000;

  return (
    <Link href={{ pathname: "/partida/[platform]/[matchId]", params: { platform, matchId: match.metadata.matchId, puuid } }} asChild>
      <Pressable style={({ pressed }) => [st.row, { borderLeftColor: accent }, pressed && { opacity: 0.7 }]}>
        <View style={st.top}>
          <Text style={[st.result, { color: accent }]}>{result}</Text>
          <Text style={st.meta} numberOfLines={1}>
            {modeName(match.info.queueId, match.info.gameMode)} · {duration(match.info.gameDuration)} · {timeAgo(ended)}
          </Text>
        </View>
        <View style={st.body}>
          <View>
            <ChampIcon data={data} championId={me.championId} size={46} />
            <Text style={st.level}>{me.champLevel}</Text>
          </View>
          <View style={st.spells}>
            <SpellIcon data={data} spellId={me.summoner1Id} />
            <SpellIcon data={data} spellId={me.summoner2Id} />
          </View>
          <View style={st.stats}>
            <Text style={st.kda}>
              {me.kills} / <Text style={{ color: colors.loss }}>{me.deaths}</Text> / {me.assists}
            </Text>
            <Text style={st.sub}>
              KDA {kda(me.kills, me.deaths, me.assists)} · {cs} CS ({(cs / Math.max(minutes, 1)).toFixed(1)})
            </Text>
          </View>
        </View>
        <View style={st.items}>
          {items.map((id, i) => (
            <ItemIcon key={i} data={data} itemId={id} />
          ))}
        </View>
      </Pressable>
    </Link>
  );
}

const st = StyleSheet.create({
  row: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderLeftWidth: 3,
    padding: 12,
    gap: 8,
  },
  top: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  result: { fontWeight: "700", fontSize: 15 },
  meta: { color: colors.muted, fontSize: 12, flexShrink: 1 },
  body: { flexDirection: "row", alignItems: "center", gap: 8 },
  level: {
    position: "absolute",
    right: -4,
    bottom: -4,
    backgroundColor: colors.night,
    color: colors.ink,
    fontSize: 10,
    paddingHorizontal: 4,
    borderRadius: 6,
    overflow: "hidden",
  },
  spells: { gap: 3 },
  stats: { flex: 1, marginLeft: 4 },
  kda: { color: colors.ink, fontSize: 17, fontWeight: "700" },
  sub: { color: colors.muted, fontSize: 12, marginTop: 2 },
  items: { flexDirection: "row", gap: 4 },
});
