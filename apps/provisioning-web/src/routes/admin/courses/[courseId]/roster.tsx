import { Title } from "@solidjs/meta";
import { RosterSnapshotView } from "@/components/roster-snapshot";

export default function AdminRosterPage(props: { params: { courseId: string } }) {
  return (
    <>
      <Title>管理员课程成员快照</Title>
      <RosterSnapshotView
        endpoint={`/api/admin/courses/${props.params.courseId}/roster`}
        title={`课程 ${props.params.courseId} 成员快照`}
        backHref={`/admin/courses/${props.params.courseId}`}
      />
    </>
  );
}
