import { Dialog } from "@ark-ui/solid/dialog";
import X from "lucide-solid/icons/x";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { css } from "styled-system/css";
import { RichMessage } from "@/components/rich-message";
import { Button } from "@/components/ui";
import { styles } from "@/styles/ui";
import { type GuideDemo, guideSteps } from "./steps";
import { guideStyles as gs } from "./styles";
import {
  courseStatusDefinitions,
  defaultGuideTopic,
  type GuideContext,
  type GuideTopic,
  guideTopics,
  otherGuideTopics,
} from "./topics";

export function GuideHelp(props: {
  context: GuideContext;
  topic: GuideTopic;
  select(topic: GuideTopic): void;
  play(demo: GuideDemo): void;
  close(): void;
}) {
  const topic = () => guideTopics[props.topic];
  const [expanded, setExpanded] = createSignal(false);
  const choicesId = createUniqueId();
  let panel!: HTMLElement;
  const choose = (id: GuideTopic) => {
    setExpanded(false);
    props.select(id);
    panel.scrollTop = 0;
  };
  return (
    <section ref={panel} class={css(gs.helpPanel)}>
      <button type="button" class={css(gs.close)} aria-label="关闭操作说明" onClick={props.close}>
        <X size={18} aria-hidden="true" />
      </button>
      <Dialog.Title class={css(gs.title, gs.helpTitle)}>{topic().title}</Dialog.Title>
      <Show when={props.context.kind === "course" ? props.context.course : undefined}>
        {(course) => (
          <p class={css(styles.muted)}>
            {course().name}（{course().code}）
          </p>
        )}
      </Show>
      <Dialog.Description class={css(gs.description)}>{topic().description}</Dialog.Description>
      <Show when={props.topic === "statuses"}>
        <dl class={css(gs.definitions)}>
          <For each={courseStatusDefinitions}>
            {(status) => (
              <div>
                <dt>{status.label}</dt>
                <dd>{status.description}</dd>
              </div>
            )}
          </For>
        </dl>
      </Show>
      <Show when={topic().next}>
        <p class={css(gs.next)}>
          <strong>建议下一步：</strong>
          <RichMessage message={topic().next} />
        </p>
      </Show>
      <Show when={topic().demos.length}>
        <p class={css(styles.muted)}>示例不会修改你的课程。</p>
      </Show>
      <div class={css(styles.actions, gs.helpActions)}>
        <button
          type="button"
          class={css(gs.helpEntry, gs.otherEntry)}
          aria-expanded={expanded()}
          aria-controls={choicesId}
          onClick={() => setExpanded(!expanded())}
        >
          其他说明
        </button>
        <For each={topic().demos}>
          {(demo) => (
            <Button type="button" data-guide-primary={demo} onClick={() => props.play(demo)}>
              {topic().demos.length > 1 ? `${guideSteps[demo].title}示例` : "查看示例"}
            </Button>
          )}
        </For>
        <Button type="button" tone="quiet" onClick={props.close}>
          关闭说明
        </Button>
      </div>
      <Show when={expanded()}>
        <div id={choicesId} class={css(gs.topicChoices)}>
          <Show when={props.topic !== defaultGuideTopic(props.context)}>
            <Button
              type="button"
              tone="quiet"
              onClick={() => choose(defaultGuideTopic(props.context))}
            >
              返回默认说明
            </Button>
          </Show>
          <For each={otherGuideTopics.filter((id) => id !== props.topic)}>
            {(id) => (
              <Button type="button" tone="quiet" onClick={() => choose(id)}>
                {guideTopics[id].title}
              </Button>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
