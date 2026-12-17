export function wikiDocument(description = '', chapters = ''): string {
  return (
    '<sklandDocument><itemId>42</itemId><metainfo><name>示例 😀</name><cover/><subTypes/></metainfo>' +
    '<description>' +
    description +
    '</description>' +
    chapters +
    '</sklandDocument>'
  )
}

// Adapted from the upstream authoring, authoring-rich and integrity fixtures (MIT).
export const draftDocument = wikiDocument(
  '<p/>',
  `<chapters name="draft">
    <chapter name="" dialog="true"/>
    <chapter name="chat" dialog="true">
      <message side="me"><text format="blocks"><p><b>rich</b></p></text><image/></message>
      <branches/><branches><branch name=""/></branches>
    </chapter>
    <chapter name="rows" table="true"><table>
      <row><cell label="a&#10;b" xml:space="preserve">  a   b<br/>  </cell></row>
    </table></chapter>
    <chapter name="audio" audio="true"><tab><audios>
      <audio name="" src="" xml:space="preserve"> text  <br/> </audio>
    </audios></tab></chapter>
  </chapters>`,
).replace('<sklandDocument>', '<sklandDocument draft="true">')

export const richDocument = wikiDocument(
  `<p xml:space="preserve">  甲 <b>乙 </b><i>丙</i> <br/>  </p>
  <h1 value="center" xml:space="preserve"><color value="#f0f"> text </color></h1>
  <a href="https://example.test/a"><b> A </b><i>B</i></a><b><pron>word</pron></b>
  <emoji id="e" custom="1"><![CDATA[ 🙂 ]]></emoji><entry type="other"/>
  <link-card href="https://example.test/card">  preview  </link-card>
  <img><id/><format/><width>10</width><height>5</height><size>30</size>
    <url>https://example.test/image</url><description xml:space="preserve">  text  </description>
    <isAIGC>false</isAIGC><clientWidth>47.5</clientWidth></img>
  <video kind="youtube" id="v" url="https://example.test/video">
    <cover url="https://example.test/cover" description="preview"/>
  </video>
  <table widths="" description="demo" horizontalBorders="1100" verticalBorders="101">
    <tr data-row="1"><td colspan="2" valign="top" background="#fcf"><p>  text  </p></td></tr>
  </table>`,
  `<chapters name="G"><chapter name="C" tabStyle="text"><tab name="A" icon="cover">
    <imgIntro><name/><type/><imgUrl/>
      <description format="blocks"><quote>details</quote></description>
    </imgIntro>
  </tab></chapter></chapters>`,
)

export const extensionDocument = wikiDocument(
  '<future xmlns:q="urn:demo" q:id="a"><q:item><td colspan="9999999"/></q:item></future>' +
    '<extension><opaque><!--keep--><?preview x?><text>label</text></opaque></extension>' +
    '<extension>&lt;opaque/&gt;</extension>',
)

export const validDocument = wikiDocument(
  '正文<b>内容</b><a href="https://example.test/wiki?x=1&amp;y=2">链接</a>',
)
export const invalidDocument = wikiDocument('<color value="unknown">内容</color>')
export const unfinishedDocument = '<sklandDocument><description><color value="f_r'
export const invalidDialog = wikiDocument(
  '',
  '<chapters name="G"><chapter name="D" dialog="true">' +
    '<branches><branch name="A"><message side="other" avatar="a"/><message side="me" avatar="b"/></branch></branches>' +
    '</chapter></chapters>',
)
