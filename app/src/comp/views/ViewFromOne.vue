
<template lang='pug'>

div.cont
    v-progress-circular(indeterminate color='secondary')

</template>


<script lang='ts' setup>

import {onMounted} from 'vue'
import {useRoute, useRouter} from 'vue-router'

import {create_design_from_one, read_one_sheet} from '@/services/from_one'
import {translate} from '@/services/i18n'
import {report_failure} from '@/services/state'


const route = useRoute()
const router = useRouter()


// Make the design and go to it, replacing this address so that going back can't make another
onMounted(async () => {
    const sheet = read_one_sheet(route.hash)
    if (!sheet){
        await router.replace({name: 'designs'})
        return
    }
    try {
        const id = await create_design_from_one(sheet)
        await router.replace({name: 'design', params: {id}})
    } catch (error){
        report_failure(error, translate('common.action_failed'))
        await router.replace({name: 'designs'})
    }
})

</script>


<style lang='sss' scoped>

.cont
    display: flex
    align-items: center
    justify-content: center
    flex-grow: 1
    height: 100%

</style>
