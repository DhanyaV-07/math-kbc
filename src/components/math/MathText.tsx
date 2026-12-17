"use client";

import React, { useMemo } from "react";
import katex from "katex";

interface MathTextProps {
  text: string;
  className?: string;
}

interface Segment {
  type: "text" | "inline" | "block";
  content: string;
}

function parseLatexSegments(input: string): Segment[] {
  const segments: Segment[] = [];
  // Matches $$...$$ (block) or $...$ (inline)
  const regex = /(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+?\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: "text",
        content: input.slice(lastIndex, match.index),
      });
    }
    const token = match[0];
    if (token.startsWith("$$") && token.endsWith("$$")) {
      segments.push({
        type: "block",
        content: token.slice(2, -2).trim(),
      });
    } else {
      segments.push({
        type: "inline",
        content: token.slice(1, -1).trim(),
      });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({
      type: "text",
      content: input.slice(lastIndex),
    });
  }

  return segments;
}

export function MathText({ text, className = "" }: MathTextProps) {
  const rendered = useMemo(() => {
    if (!text) return [];
    return parseLatexSegments(text).map((seg, idx) => {
      if (seg.type === "text") {
        return { idx, type: "text" as const, html: seg.content };
      }
      const html = katex.renderToString(seg.content, {
        displayMode: seg.type === "block",
        throwOnError: false,
        strict: false,
      });
      return { idx, type: seg.type, html };
    });
  }, [text]);

  return (
    <span className={`leading-relaxed break-words ${className}`}>
      {rendered.map((item) => {
        if (item.type === "text") {
          return <React.Fragment key={item.idx}>{item.html}</React.Fragment>;
        }
        if (item.type === "block") {
          return (
            <span
              key={item.idx}
              className="block my-2 overflow-x-auto text-center"
              dangerouslySetInnerHTML={{ __html: item.html }}
            />
          );
        }
        return (
          <span
            key={item.idx}
            className="inline-block align-middle mx-0.5"
            dangerouslySetInnerHTML={{ __html: item.html }}
          />
        );
      })}
    </span>
  );
}
