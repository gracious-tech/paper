
import postcss_nested from 'postcss-nested'


// Styles are SugarSS (Vite picks its parser for lang='sss'), with nesting flattened here
export default {
    plugins: [postcss_nested],
}
