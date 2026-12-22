
<template lang='pug'>

component.icon(:is='icons[name]')

</template>


<script lang='ts' setup>


import drag_indicator from '@material-symbols/svg-400/outlined/drag_indicator.svg?component'
import close from '@material-symbols/svg-400/outlined/close.svg?component'
import arrow_back from '@material-symbols/svg-400/outlined/arrow_back.svg?component'
import expand_more from '@material-symbols/svg-400/outlined/expand_more.svg?component'
import expand_less from '@material-symbols/svg-400/outlined/expand_less.svg?component'
import chevron_left from '@material-symbols/svg-400/outlined/chevron_left.svg?component'
import chevron_right from '@material-symbols/svg-400/outlined/chevron_right.svg?component'
import copyright from '@material-symbols/svg-400/outlined/copyright.svg?component'
import subject from '@material-symbols/svg-400/outlined/subject.svg?component'
import download from '@material-symbols/svg-400/outlined/download.svg?component'
import upload from '@material-symbols/svg-400/outlined/upload.svg?component'
import error from '@material-symbols/svg-400/outlined/error.svg?component'
import info from '@material-symbols/svg-400/outlined/info.svg?component'
import more_vert from '@material-symbols/svg-400/outlined/more_vert.svg?component'
import more_horiz from '@material-symbols/svg-400/outlined/more_horiz.svg?component'
import lists from '@material-symbols/svg-400/outlined/lists.svg?component'
import history_toggle_off from '@material-symbols/svg-400/outlined/history_toggle_off.svg?component'
import add from '@material-symbols/svg-400/outlined/add.svg?component'
import content_copy from '@material-symbols/svg-400/outlined/content_copy.svg?component'
import delete_icon from '@material-symbols/svg-400/outlined/delete.svg?component'
import group from '@material-symbols/svg-400/outlined/group.svg?component'
import share from '@material-symbols/svg-400/outlined/share.svg?component'
import account_circle from '@material-symbols/svg-400/outlined/account_circle.svg?component'
import account_circle_fill from '@material-symbols/svg-400/outlined/account_circle-fill.svg?component'
import no_accounts from '@material-symbols/svg-400/outlined/no_accounts.svg?component'
import straighten from '@material-symbols/svg-400/outlined/straighten.svg?component'
import menu_book from '@material-symbols/svg-400/outlined/menu_book.svg?component'
import description from '@material-symbols/svg-400/outlined/description.svg?component'
import print from '@material-symbols/svg-400/outlined/print.svg?component'
import refresh from '@material-symbols/svg-400/outlined/refresh.svg?component'
import warning from '@material-symbols/svg-400/outlined/warning.svg?component'
import check from '@material-symbols/svg-400/outlined/check.svg?component'
import check_circle from '@material-symbols/svg-400/outlined/check_circle.svg?component'
import cancel from '@material-symbols/svg-400/outlined/cancel.svg?component'
import search from '@material-symbols/svg-400/outlined/search.svg?component'
import edit from '@material-symbols/svg-400/outlined/edit.svg?component'
import help from '@material-symbols/svg-400/outlined/help.svg?component'
import mail from '@material-symbols/svg-400/outlined/mail.svg?component'
import payments from '@material-symbols/svg-400/outlined/payments.svg?component'
import translate from '@material-symbols/svg-400/outlined/translate.svg?component'
import zoom_in from '@material-symbols/svg-400/outlined/zoom_in.svg?component'
import fit_width from '@material-symbols/svg-400/outlined/fit_width.svg?component'
import install_mobile from '@material-symbols/svg-400/outlined/install_mobile.svg?component'
import install_desktop from '@material-symbols/svg-400/outlined/install_desktop.svg?component'
import settings from '@material-symbols/svg-400/outlined/settings.svg?component'
import photo_library from '@material-symbols/svg-400/outlined/photo_library.svg?component'
import open_in_new from '@material-symbols/svg-400/outlined/open_in_new.svg?component'

import planner_banner from '@/assets/planner_banner.svg?component'
import donate from '@/assets/icons/donate.svg?component'
import google from '@/assets/icons/google.svg?component'


import type {FunctionalComponent} from 'vue'


defineProps({
    name: {required: true, type: String},
})


const icons = {
    drag_indicator, close, arrow_back, expand_more, expand_less, chevron_left, chevron_right, planner_banner,
    copyright,
    subject, download, upload, error, info, more_vert, more_horiz, lists, history_toggle_off, donate,
    add, content_copy, 'delete': delete_icon, group, share, account_circle, account_circle_fill,
    straighten,
    menu_book, description, print, refresh, warning, check, check_circle, cancel, search, edit, help, mail,
    payments, google, no_accounts, translate, zoom_in, fit_width, install_mobile,
    install_desktop, photo_library, settings, open_in_new,
} as Record<string, FunctionalComponent>


</script>


<style lang='sss' scoped>

.icon
    height: 24px
    width: 24px
    fill: currentColor

</style>
