import { useEffect, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { confirmAction } from "../../lib/confirm";
import { getSocket } from "../../lib/realtime";
import { useAsync } from "../../lib/useAsync";
import { C, R, S } from "../../lib/theme";
import { Avatar, Button, Card, ErrorState, Header, Loading, Notice, Row, Screen, Txt, useToast } from "../../components/ui";
import { ChessBoard, type ChessView } from "../../components/games/ChessBoard";
import { DominoTable, type DominoView } from "../../components/games/DominoTable";

type Player = { id: string; username: string; displayName: string; avatarUrl: string | null; seat: number; state: string };
type GridView = { board: (number | null)[]; turn: number; winnerSeat: number | null; draw: boolean; reason?: string | null; check?: boolean };
type Session = { id: string; game: string; status: string; state: GridView; winnerId: string | null; players: Player[] };

export default function GameSessionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const s = useAsync(() => api<Session>(`/game-sessions/${id}`), [id]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const so = getSocket();
    const h = (v: Session) => { if (v.id === id) s.setData(v); };
    so?.on("game:update", h);
    return () => { so?.off("game:update", h); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (path: string, body: object = {}) => {
    setBusy(true);
    try { const r = await api<{ session: Session }>(`/game-sessions/${id}/${path}`, { body }); s.setData(r.session); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const title = s.data ? t(`games.names.${s.data.game}`) : t("games.title");
  if (s.error) return <Screen><Header title={title} onBack={() => router.back()} /><ErrorState error={s.error} onRetry={s.reload} /></Screen>;
  if (!s.data) return <Screen><Header title={title} onBack={() => router.back()} /><Loading /></Screen>;
  const v = s.data, st = v.state;
  const mine = v.players.find((p) => p.id === user?.id);
  const over = v.status === "finished" || v.status === "abandoned";
  const myTurn = v.status === "playing" && !!mine && st.turn === mine.seat;
  const isChess = v.game === "chess", isDomino = v.game === "domino", c4 = v.game === "connect4";
  const reasonText = st.reason && st.reason !== "domino" ? t(isChess ? `games.chess.${st.reason}` : `games.domino.${st.reason}`) : null;
  const result = !over ? null : st.draw && !v.winnerId ? t("games.draw") : v.winnerId === user?.id ? t("games.won") : t("games.lost");
  const status = result ? `${result}${reasonText ? ` · ${reasonText}` : ""}` : v.status === "waiting" ? t("games.waiting") : `${myTurn ? t("games.yourTurn") : t("games.theirTurn")}${isChess && st.check ? ` · ${t("games.chess.check")}` : ""}`;
  const seatLabel = (seat: number) => isChess ? t(seat === 0 ? "games.chess.white" : "games.chess.black")
    : isDomino ? (v.status === "waiting" ? "" : t("games.domino.tiles", { n: (st as unknown as DominoView).handCounts[seat] }))
    : c4 ? "●" : seat === 0 ? "X" : "O";
  const cols = c4 ? 7 : 3;
  const cell = Math.min((Math.min(width, 480) - S(4) - (cols - 1) * 6) / cols, c4 ? 56 : 96);
  return (
    <Screen>
      <Header title={title} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2), paddingBottom: S(6) }}>
        <Card>
          <Row style={{ justifyContent: "space-between" }}>
            {v.players.map((p) => {
              const on = v.status === "playing" && st.turn === p.seat;
              return (
                <Row key={p.id} gap={1} style={{ padding: S(0.75), borderRadius: R.md, borderWidth: 2, borderColor: on ? C.violet : "transparent" }}>
                  <Avatar uri={p.avatarUrl} name={p.displayName} size={36} />
                  <View><Txt variant="bold" numberOfLines={1}>{p.displayName}</Txt><Txt variant="small" style={{ color: c4 ? (p.seat === 0 ? C.purple : C.blue) : C.muted }}>{seatLabel(p.seat)}</Txt></View>
                </Row>
              );
            })}
          </Row>
        </Card>
        <Notice kind={over ? (v.winnerId === user?.id ? "success" : "info") : "info"} text={status} />
        {v.status === "waiting" && mine?.state === "invited" && <Button title={t("games.accept")} loading={busy} onPress={() => act("accept")} />}
        {isChess && mine && v.status !== "waiting" ? <ChessBoard state={st as unknown as ChessView} seat={mine.seat} canMove={myTurn && !busy} onMove={(m) => act("move", m)} />
          : isDomino && mine && v.status !== "waiting" ? <DominoTable state={st as unknown as DominoView} seat={mine.seat} canMove={myTurn && !busy} onMove={(m) => act("move", m)} />
          : !isChess && !isDomino && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, width: cols * cell + (cols - 1) * 6, alignSelf: "center", direction: "ltr" }}>
              {st.board.map((x, i) => (
                <Pressable key={i} accessibilityRole="button" accessibilityLabel={`${i}`} disabled={!myTurn || busy || (c4 ? st.board[i % 7] !== null : x !== null)}
                  onPress={() => act("move", c4 ? { column: i % 7 } : { cell: i })}
                  style={{ width: cell, height: cell, borderRadius: R.md, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border, alignItems: "center", justifyContent: "center" }}>
                  {x !== null && (c4
                    ? <View style={{ width: cell * 0.7, height: cell * 0.7, borderRadius: cell, backgroundColor: x === 0 ? C.purple : C.blue }} />
                    : <Txt style={{ fontSize: cell * 0.45, lineHeight: cell * 0.6, color: x === 0 ? C.violet : C.blue }}>{x === 0 ? "X" : "O"}</Txt>)}
                </Pressable>
              ))}
            </View>
          )}
        {v.status === "playing" && mine && (
          <Button kind="ghost" small title={t("games.resign")} disabled={busy}
            onPress={async () => { if (await confirmAction(t("games.resign"), "", t("games.resign"), t("common.cancel"))) act("resign"); }} />
        )}
      </ScrollView>
    </Screen>
  );
}
