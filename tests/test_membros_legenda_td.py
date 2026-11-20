"""20/11/2026: nos posts antigos do colorcodedlyrics, a legenda dos membros é uma célula centralizada da tabela do alto
(ITZY "WANNABE", 2020), e não um parágrafo; sem ler a célula, a música ficava sem membros (sem You & Me, só a capa)."""
from app import membros

POST_ANTIGO = """<table>
<tbody>
<tr>
<td>
<h2 style="text-align: center">WANNABE</h2>
<p style="text-align: center"><span style="text-decoration: underline">IT&#8217;z ME</span><br />
2020.03.09</p>
</td>
<td style="text-align: right"><img src="x.jpg" alt="" /></td>
</tr>
<tr>
<td style="text-align: center"><span style="color: #d0d02e">Yeji</span>, <span style="color: #ff6600">Lia</span>, <span style="color: #860494">Ryujin</span>, <span style="color: #3366fa">Chaeryeong</span>, <span style="color: #49d32b">Yuna</span></td>
<td style="text-align: right"><strong>Lyrics/작사</strong>: 별들의전쟁</td>
</tr>
</tbody>
</table>"""


def test_a_legenda_numa_celula_da_tabela():
    assert membros.legend(POST_ANTIGO) == {"Yeji": "#d0d02e", "Lia": "#ff6600", "Ryujin": "#860494", "Chaeryeong": "#3366fa", "Yuna": "#49d32b"}

