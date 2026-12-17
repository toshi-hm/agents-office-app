/** Shows remaining characters or overage for a prompt with a server-enforced length limit. */
export const PromptLengthHint = ({
  length,
  limit,
  hasAttachments = false,
}: {
  length: number;
  limit: number;
  hasAttachments?: boolean;
}) => {
  const remaining = limit - length;
  if (remaining < 0) {
    return (
      <p className="field-hint field-hint--error prompt-limit" role="alert">
        {-remaining} 文字超過（{limit}文字まで
        {hasAttachments ? '・添付ファイルのパスを含む' : ''}）
      </p>
    );
  }
  return (
    <p className="field-hint prompt-limit">
      残り {remaining} 文字{hasAttachments ? '（添付ファイルのパスを含む）' : ''}
    </p>
  );
};
