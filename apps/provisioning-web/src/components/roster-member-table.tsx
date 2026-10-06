import { For } from "solid-js";
import { css } from "styled-system/css";
import type { RosterMemberSummary } from "@/shared/roster";
import { styles } from "@/styles/ui";

export function RosterMemberTable(props: { members: RosterMemberSummary[] }) {
  return (
    <section class={css(styles.tableScroll)} aria-label="成员快照表格">
      <table class={css(styles.table)}>
        <thead>
          <tr>
            <th class={css(styles.tableCell)} scope="col">
              SIS ID
            </th>
            <th class={css(styles.tableCell)} scope="col">
              邮箱
            </th>
            <th class={css(styles.tableCell)} scope="col">
              状态
            </th>
          </tr>
        </thead>
        <tbody>
          <For each={props.members}>
            {(member) => (
              <tr>
                <td class={css(styles.tableCell)}>{member.sisId}</td>
                <td class={css(styles.tableCell)}>{member.email ?? "—"}</td>
                <td class={css(styles.tableCell)}>
                  {member.status === "active" ? "在读" : "已离课"}
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </section>
  );
}
