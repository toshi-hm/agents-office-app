/** Also accepts messages saved by older servers; unknown details stay intact. */
export const describeFailure = (message: string): string => {
  if (message === 'server_restarted')
    return 'バックエンドが再起動したため、作業が中断されました。「もう一度依頼」からやり直してください。';
  if (message === 'model_unavailable')
    return 'モデルを利用できないため、別のモデルに切り替えました。';
  if (message === 'Completed successfully.') return '作業が完了しました。';
  const start = /^Could not start (claude|codex|agy) in /.exec(message);
  if (start)
    return `${start[1]} を起動できませんでした。CLI のインストール、ログイン状態、作業フォルダを確認してください。`;
  const exit = /^(claude|codex|agy) exited with code (\d+)\./.exec(message);
  if (exit)
    return `${exit[1]} が終了コード ${exit[2]} で停止しました。CLI のログを確認して、もう一度依頼してください。`;
  const report = /^(claude|codex|agy) reported an error:/.exec(message);
  if (report) return `${report[1]} がエラーを報告しました。CLI のログを確認してください。`;
  return message;
};
