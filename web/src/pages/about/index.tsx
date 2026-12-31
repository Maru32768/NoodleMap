import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { UnderlineLink } from "@/components/underline-link.tsx";
import { BackToMapLink } from "@/features/search/search-navigation.tsx";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { PRIVACY_POLICY_ID } from "@/utils/path.ts";
import { Box, type BoxProps, Heading } from "@chakra-ui/react";
import { type ReactNode, useEffect } from "react";
import { useLocation } from "react-router";

const THIRD_PARTY_LICENSES_FILE = "third-party-licenses.txt";
const ISSUES_URL = "https://github.com/Maru32768/NoodleMap/issues";
const X_URL = "https://x.com/Maru32768";

function Section({
  title,
  children,
  as = "h2",
  ...props
}: {
  title: string;
  children: ReactNode;
  as?: "h2" | "h3";
} & Pick<BoxProps, "id" | "gap">) {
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
        <p>
          本サイトは、閲覧にアカウントの登録を求めず、閲覧する人の個人情報を保存しません。ログインは管理者(運営者本人)だけが使います。ほかのGoogleアカウントでのログインは拒否し、その情報を保存しません。
        </p>

        <SubSection title="記録される情報">
          <p>
            アクセスしたとき、IPアドレスやアクセス日時などの接続情報が、サーバーとホスティング事業者のログに記録されることがあります。これらは、不正な利用の防止とセキュリティの確保に使います。
          </p>
          <p>
            検索条件と地図の表示位置、通信を減らすための地図のデータ、店舗の一覧と写真の縮小画像は、ブラウザの中に保存します。現在地は地図の表示と店舗までの距離の計算に使い、座標をサーバーへは送りません。ただし地図を表示すると、表示している範囲の地図データを配信元から取得します。
          </p>
          <p>
            Cookieは、管理者のログイン状態を保つために使います。このほか、ログインページを開くと、Googleのログイン機能(Google
            Identity
            Services)が、表示の状態を覚えるためのCookie(g_state)を置きます。
          </p>
        </SubSection>

        <SubSection title="保存と管理">
          <p>
            接続情報は、米国の事業者であるGoogle LLC(Google Cloud)とCloudflare,
            Inc.のサービスに記録されます。通信はHTTPSで暗号化します。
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
            <li>Google LLC(Google Cloud): 本サイトの配信</li>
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

        <SubSection title="改定">
          <p>内容を変えるときは、このページを更新します。</p>
          <p>2026年12月31日 改定</p>
          <p>2026年12月28日 改定</p>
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
          不具合の報告や問い合わせは、
          <ExternalLink href={ISSUES_URL}>GitHub Issues</ExternalLink>またはX(
          <ExternalLink href={X_URL}>@Maru32768</ExternalLink>
          )で受け付けます。
        </p>
        <p>
          いずれの場合も、氏名･住所･メールアドレスなどの個人情報は送信しないでください。
        </p>
      </Section>
    </ScrollPage>
  );
}
