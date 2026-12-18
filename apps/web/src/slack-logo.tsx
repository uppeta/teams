/**
 * Slack 渠道的标记：茄紫色底上一个「#」（频道的意思），图形自己画的，不用 Slack 的商标图案；
 * 「Slack」商标归 Salesforce 所有，这里只用来标明渠道。底色在 styles/im.css 的 .im-channel-mark.slack。
 */
export function SlackLogo({ size = 14 }: { size?: number }) {
  return (
    <svg
      className="slack-logo"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M9.5 4 8 20M16 4l-1.5 16M4.5 9h16M3.5 15h16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
