import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { UnderlineLink } from "@/components/underline-link.tsx";
import { BackToMapLink } from "@/features/search/search-navigation.tsx";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { PRIVACY_POLICY_PATH } from "@/utils/path.ts";
import { Box, type BoxProps, Heading } from "@chakra-ui/react";
import { type ReactNode, useEffect } from "react";
import { useLocation } from "react-router";

const PRIVACY_POLICY_ID = PRIVACY_POLICY_PATH.split("#")[1];
const THIRD_PARTY_LICENSES_FILE = "third-party-licenses.txt";
const ISSUES_URL = "https://github.com/Maru32768/NoodleMap/issues";
const CONTACT_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSdgfRss7sVtDRWDtao-zDIfPV3f_jzb_b5umTL6CDnu2GB4Qw/viewform?hl=ja&usp=pp_url&entry.1319282868=NoodleMap";

function Section({
  title,
  children,
  as = "h2",
  ...props
}: {
  title: string;
  children: ReactNode;
  as?: "h2" | "h3";
} & BoxProps) {
  return (
    <Box
      as="section"
      display="flex"
      flexDirection="column"
      gap="8px"
      {...props}
    >
      <Heading as={as} fontSize={as === "h2" ? "20px" : "16px"} color="nm.ink">
        {title}
      </Heading>
      {children}
    </Box>
  );
}

function SubSection(props: { title: string; children: ReactNode }) {
  return <Section as="h3" {...props} />;
}

function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <UnderlineLink to={href} target="_blank" rel="noreferrer">
      {children}
    </UnderlineLink>
  );
}

export default function AboutPage() {
  useDocumentTitle("このサイトについて");
  const { hash } = useLocation();
  // React Router does not scroll to a hash, and this lazy page renders after the browser has tried.
  useEffect(() => {
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    }
  }, [hash]);
  return (
    <ScrollPage
      size="narrow"
      contentProps={{
        display: "flex",
        flexDirection: "column",
        gap: "24px",
        fontSize: "14px",
        lineHeight: "1.8",
        color: "nm.ink",
        css: { "& ul": { paddingLeft: "1.5em", listStyle: "disc" } },
      }}
    >
      <BackToMapLink />
      <Heading as="h1" fontFamily="display" fontSize="24px" color="nm.ink">
        このサイトについて
      </Heading>

      <p>
        NoodleMap(以下｢本サイト｣)は、Maru32768が個人で運営する、ラーメン･うどん店の記録と地図のサイトです。
      </p>

      <Section id={PRIVACY_POLICY_ID} title="プライバシーポリシー" gap="16px">
        <p>本サイトでの利用者の情報の扱いを、次のとおり定めます。</p>

        <SubSection title="取得する情報">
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
            <li>
              お問い合わせのとき:
              フォームに入力した内容と、Googleアカウントの確認済みメールアドレス
            </li>
          </ul>
          <p>
            ログインしなくても閲覧できます。検索条件と地図の表示位置はブラウザの中に保存します。現在地は地図の表示と店舗までの距離の計算に使い、座標をサーバーへは送りません。ただし地図を表示すると、表示している範囲の地図データを配信元から取得します。
          </p>
        </SubSection>

        <SubSection title="利用目的">
          <ul>
            <li>ログインと、ログイン状態の維持</li>
            <li>管理者かどうかの確認</li>
            <li>マイページでの、ログイン中の端末の表示</li>
            <li>不正な利用の防止と、セキュリティの確保</li>
            <li>お問い合わせへの返信と、開示･削除依頼の本人確認</li>
          </ul>
        </SubSection>

        <SubSection title="第三者への提供">
          <p>法令に基づく場合を除き、本人の同意なく第三者に提供しません。</p>
        </SubSection>

        <SubSection title="保存と管理">
          <p>
            アカウントやアクセスに関する情報は、米国の事業者であるRender
            Services, Inc.とCloudflare,
            Inc.のサービスに保存します。通信はHTTPSで暗号化し、ログイン状態を表すトークンはハッシュ値にして保存します。
          </p>
          <p>
            お問い合わせ内容と返信先のメールアドレスはGoogle
            LLCのGoogleフォームに保存し、対応が済んで不要になったら削除します。
          </p>
          <p>
            データベースのバックアップは非公開で保管します。作成から90日を過ぎると自動削除の対象になり、処理の完了まで時間がかかることがあります。
          </p>
        </SubSection>

        <SubSection title="外部に送信される情報">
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
        </SubSection>

        <SubSection title="利用条件">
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
        </SubSection>

        <SubSection title="開示と削除の依頼">
          <p>
            保存している情報の開示、訂正、利用停止、アカウントの削除を希望するときは、本サイトにログインしたGoogleアカウントで
            <ExternalLink href={CONTACT_URL}>お問い合わせフォーム</ExternalLink>
            から依頼してください。本人であることを確かめてから対応します。
          </p>
          <p>
            アカウントを削除すると、登録情報とログイン中の全端末のセッションを削除します。削除前のバックアップには保管期間中、情報が残る場合があります。復元時には削除依頼を再適用します。
          </p>
        </SubSection>

        <SubSection title="改定">
          <p>内容を変えるときは、このページを更新します。</p>
          <p>2026年12月26日 改定</p>
          <p>2026年12月18日 制定</p>
        </SubSection>
      </Section>

      <Section title="地図と駅データの出典">
        <p>
          背景地図には
          <ExternalLink href="https://protomaps.com/">Protomaps</ExternalLink>と
          <ExternalLink href="https://www.openstreetmap.org/copyright">
            © OpenStreetMap contributors
          </ExternalLink>
          のデータを使っています。
        </p>
        <p>
          店舗の位置の取得には国土地理院の住所検索を通じて
          <ExternalLink href="https://geocode.csis.u-tokyo.ac.jp/">
            CSISシンプルジオコーディング実験(街区レベル位置参照情報)
          </ExternalLink>
          を利用しています。
        </p>
        <p>
          最寄駅の表示には、国土交通省の
          <ExternalLink href="https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2024.html">
            国土数値情報(鉄道データ)
          </ExternalLink>
          (
          <ExternalLink href="https://creativecommons.org/licenses/by/4.0/deed.ja">
            CC BY 4.0
          </ExternalLink>
          )を加工し、同じ駅の複数の路線をまとめて求めた駅の中心位置を使っています。
        </p>
      </Section>

      <Section title="オープンソースソフトウェア">
        <p>
          本サイトは、オープンソースのソフトウェアを使っています。それぞれの著作権表示とライセンスは
          <ExternalLink href={`/${THIRD_PARTY_LICENSES_FILE}`}>
            ライセンスの一覧
          </ExternalLink>
          にあります。
        </p>
        <p>
          文字の表示には、Noto Sans JP Medium(© 2014–2021 Adobe、
          <ExternalLink href="https://openfontlicense.org/open-font-license-official-text/">
            SIL Open Font License 1.1
          </ExternalLink>
          )を使っています。
        </p>
      </Section>

      <Section title="連絡先">
        <p>
          <ExternalLink href={CONTACT_URL}>Googleフォーム</ExternalLink>
          の送信にはGoogleへのログインが必要です。返信にはそのアカウントのメールアドレスを使います。パスワードや認証情報は送らないでください。
        </p>
        <p>
          不具合は<ExternalLink href={ISSUES_URL}>GitHub Issues</ExternalLink>
          でも報告できます。内容は公開されるため、個人情報や削除依頼は書き込まないでください。
        </p>
        <p>運営者の氏名と住所は、求めに応じて遅滞なく回答します。</p>
      </Section>
    </ScrollPage>
  );
}
