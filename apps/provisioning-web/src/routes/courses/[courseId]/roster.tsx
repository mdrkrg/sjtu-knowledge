import { Title } from "@solidjs/meta";
import { RosterSnapshotView } from "@/components/roster-snapshot";

export default function TeacherRosterPage(props: { params: { courseId: string } }) {
  return (
    <>
      <Title>课程成员快照</Title>
      <RosterSnapshotView
        endpoint={`/api/courses/${props.params.courseId}/roster`}
        title={`课程 ${props.params.courseId} 成员快照`}
        backHref={`/courses#course-${props.params.courseId}`}
      />
    </>
  );
}
