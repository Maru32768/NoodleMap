import { BackToMapLink } from "@/features/meal-records/record-navigation.tsx";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { Box, Flex, Heading } from "@chakra-ui/react";
import type { ReactNode } from "react";

const ISSUES_URL = "https://github.com/Maru32768/NoodleMap/issues";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box as="section" display="flex" flexDirection="column" gap="8px">
      <Heading as="h2" fontSize="16px" color="nm.ink">
        {title}
      </Heading>
      {children}
    </Box>
  );
}

function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      <Box as="span" textDecoration="underline">
        {children}
      </Box>
    </a>
  );
}

export default function PrivacyPage() {
  useDocumentTitle("プライバシーポリシー");
  return (
    <Box
      h="100%"
      overflowY="auto"
      bg="nm.bg"
      px="16px"
      pt="32px"
      pb="calc(32px + var(--nm-footer-h))"
    >
      <Box
        maxW="640px"
        mx="auto"
        display="flex"
        flexDirection="column"
        gap="24px"
        fontSize="14px"
        lineHeight="1.8"
        color="nm.ink"
        css={{ "& ul": { paddingLeft: "1.5em", listStyle: "disc" } }}
      >
        <Flex alignItems="center" justifyContent="space-between" gap="12px">
          <Heading as="h1" fontFamily="display" fontSize="24px" color="nm.ink">
            プライバシーポリシー
          </Heading>
          <BackToMapLink />
        </Flex>

        <p>
          NoodleMap(以下｢本サイト｣)は、Maru32768が個人で運営する、ラーメン･うどん店の記録と地図のサイトです。本サイトでの利用者の情報の扱いを、次のとおり定めます。
        </p>

        <Section title="取得する情報">
          <ul>
            <li>
              Googleアカウントでログインしたとき:
              メールアドレスと、GoogleのアカウントID。名前やプロフィール写真は保存しません。
            </li>
            <li>
              ログイン中:
              ブラウザのユーザーエージェントと、ログインした日時と有効期限。ログイン状態を保つためにCookieを使います。
            </li>
            <li>
              アクセスしたとき:
              IPアドレスやアクセス日時などの接続情報が、サーバーとホスティング事業者のログに記録されることがあります。
            </li>
          </ul>
          <p>
            ログインしなくても閲覧できます。検索条件と地図の表示位置はブラウザの中に保存します。現在地は地図の表示と店舗までの距離の計算に使い、座標をサーバーへは送りません。ただし地図を表示すると、表示している範囲の地図データを配信元から取得します。
          </p>
        </Section>

        <Section title="利用目的">
          <ul>
            <li>ログインと、ログイン状態の維持</li>
            <li>管理者かどうかの確認</li>
            <li>マイページでの、ログイン中の端末の表示</li>
            <li>不正な利用の防止と、セキュリティの確保</li>
          </ul>
        </Section>

        <Section title="第三者への提供">
          <p>法令に基づく場合を除き、本人の同意なく第三者に提供しません。</p>
        </Section>

        <Section title="保存と管理">
          <p>
            取得した情報は、米国の事業者であるRender Services, Inc.とCloudflare,
            Inc.のサービスに保存します。通信はHTTPSで暗号化し、ログイン状態を表すトークンはハッシュ値にして保存します。データベースのバックアップは非公開の保存先に置きます。
          </p>
        </Section>

        <Section title="外部に送信される情報">
          <p>
            本サイトは次のサービスを使うため、ブラウザからこれらの事業者へ、IPアドレスやユーザーエージェントなどが送信されます。
          </p>
          <ul>
            <li>Google LLC(Google Fonts): 文字の表示</li>
            <li>
              Google LLC(Google Identity Services):
              Googleアカウントでのログイン(ログインページだけ)
            </li>
            <li>GitHub, Inc.(GitHub Pages): 地図の文字と記号の表示</li>
            <li>
              Cloudflare, Inc.: 本サイトへの通信の中継と、地図データと画像の配信
            </li>
            <li>Render Services, Inc.: 本サイトの配信</li>
          </ul>
          <p>
            管理者向けの機能では、入力した店名や住所と、写真の撮影地点を、サーバーからGoogle
            LLC(Google Place ID検索)と国土地理院(住所から座標の取得)へ送ります。
          </p>
        </Section>

        <Section title="利用条件">
          <p>
            本サイトは、店舗をGoogleマップで開くリンクと、店舗のGoogle Place
            IDを調べる管理者向けの機能で、Google
            Mapsの機能とコンテンツを使っています。これらの利用には、
            <ExternalLink href="https://maps.google.com/help/terms_maps.html">
              Google マップ/Google Earth 追加利用規約
            </ExternalLink>
            と
            <ExternalLink href="https://policies.google.com/privacy">
              Googleプライバシーポリシー
            </ExternalLink>
            が適用されます。
          </p>
        </Section>

        <Section title="開示と削除の依頼">
          <p>
            保存している情報の開示、訂正、利用停止、アカウントの削除を希望するときは、下の連絡先から依頼してください。本人であることを確かめてから対応します。
          </p>
        </Section>

        <Section title="連絡先">
          <p>
            <ExternalLink href={ISSUES_URL}>
              GitHubのリポジトリのIssue
            </ExternalLink>
            から連絡してください。Issueは公開されるため、メールアドレスなどの個人情報は書かないでください。本人確認の方法は返信で案内します。
          </p>
          <p>運営者の氏名と住所は、求めに応じて遅滞なく回答します。</p>
        </Section>

        <Section title="改定">
          <p>内容を変えるときは、このページを更新します。</p>
          <p>2026年12月18日 制定</p>
        </Section>
      </Box>
    </Box>
  );
}
